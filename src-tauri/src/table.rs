use crate::engine::*;
use calamine::{open_workbook_auto, Data, Reader, Sheets};
use encoding_rs_io::DecodeReaderBytesBuilder;
use ignore::{overrides::OverrideBuilder, WalkBuilder};
use regex::{Regex, RegexBuilder};
use serde::Serialize;
use std::{fs::File, io::Read, path::Path};

fn column(mut n: usize) -> String {
    let mut result = String::new();
    loop {
        result.insert(0, (b'A' + (n % 26) as u8) as char);
        if n < 26 {
            return result;
        }
        n = n / 26 - 1;
    }
}
fn clip(s: &str, limit: usize) -> String {
    if s.len() <= limit {
        return s.to_owned();
    }
    format!("{}…", &s[..s.floor_char_boundary(limit)])
}
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn ext(path: &Path) -> String {
    path.extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase()
}
fn supported(path: &Path) -> bool {
    matches!(
        ext(path).as_str(),
        "csv" | "tsv" | "xls" | "xlsx" | "xlsm" | "xlsb"
    ) && !path
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .starts_with("~$")
}

#[derive(Serialize, Default)]
pub struct Schema {
    pub columns: Vec<String>,
    pub sheets: Vec<String>,
    pub files: usize,
    pub partial: bool,
    pub warning: String,
}

fn csv_file(path: &Path, force_gbk: bool) -> Result<csv::Reader<Box<dyn Read>>, String> {
    let mut sample = vec![0; 65536];
    let bytes = File::open(path)
        .map_err(err)?
        .read(&mut sample)
        .map_err(err)?;
    sample.truncate(bytes);
    let gbk = force_gbk
        || (!sample.starts_with(&[0xef, 0xbb, 0xbf])
            && std::str::from_utf8(&sample).is_err_and(|e| e.error_len().is_some()));
    let delimiter = if ext(path) == "tsv" {
        b'\t'
    } else {
        let mut counts = [0usize; 3];
        let mut quoted = false;
        for b in sample {
            if b == b'"' {
                quoted = !quoted;
            }
            if quoted {
                continue;
            }
            match b {
                b'\n' => break,
                b',' => counts[0] += 1,
                b'\t' => counts[1] += 1,
                b';' => counts[2] += 1,
                _ => (),
            }
        }
        if counts[1] > counts[0] && counts[1] > counts[2] {
            b'\t'
        } else if counts[2] > counts[0] {
            b';'
        } else {
            b','
        }
    };
    let decoder = DecodeReaderBytesBuilder::new()
        .encoding(gbk.then_some(encoding_rs::GB18030))
        .bom_override(true)
        .build(File::open(path).map_err(err)?);
    Ok(csv::ReaderBuilder::new()
        .delimiter(delimiter)
        .has_headers(false)
        .flexible(true)
        .from_reader(Box::new(decoder)))
}

struct Scan<'a> {
    q: &'a Query,
    runner: &'a Runner,
    pattern: Option<Regex>,
    send: &'a mut dyn FnMut(Vec<Row>) -> bool,
    result: Summary,
    schema: Schema,
    batch: Vec<Row>,
    hits: usize,
    bytes: usize,
    eligible: usize,
    path: String,
    sheet: String,
    header: Vec<String>,
    wanted: Vec<String>,
    failed: usize,
}

impl Scan<'_> {
    fn stop(&self) -> bool {
        self.runner.stopped() || self.result.limited || self.schema.partial
    }
    fn problem(&mut self, message: String) {
        self.failed += 1;
        if self.failed <= 3 {
            if !self.result.warning.is_empty() {
                self.result.warning.push('\n');
            }
            self.result.warning.push_str(&clip(&message, 250));
        }
    }
    fn sheet(&mut self, name: &str) -> bool {
        self.header.clear();
        self.sheet = name.to_string();
        if !name.is_empty() && !self.schema.sheets.contains(&self.sheet) {
            self.schema.sheets.push(name.into());
        }
        self.q.sheet.is_empty() || name.eq_ignore_ascii_case(&self.q.sheet)
    }
    // false ends the current sheet, without skipping the rest of the workbook.
    fn row(&mut self, number: usize, cells: &[String]) -> Result<bool, String> {
        if self.stop() {
            return Ok(false);
        }
        let hr = self.q.header.max(1);
        if number < hr {
            return Ok(true);
        }
        if number == hr {
            self.header = cells
                .iter()
                .enumerate()
                .map(|(i, s)| {
                    if s.trim().is_empty() {
                        format!("列 {}", column(i))
                    } else {
                        s.trim().to_string()
                    }
                })
                .collect();
            if self.pattern.is_none() {
                for name in &self.header {
                    if self.schema.columns.len() >= 1000 {
                        self.schema.partial = true;
                        break;
                    }
                    if !self.schema.columns.contains(name) {
                        self.schema.columns.push(name.clone())
                    }
                }
                return Ok(false);
            }
            if !self.wanted.is_empty()
                && !self
                    .header
                    .iter()
                    .any(|s| self.wanted.contains(&s.to_lowercase()))
            {
                return Ok(false);
            }
            self.eligible += 1;
            return Ok(true);
        }
        if self.header.is_empty() {
            return Ok(false);
        }
        let Some(pattern) = &self.pattern else {
            return Ok(false);
        };
        let name = |i: usize| {
            self.header
                .get(i)
                .cloned()
                .unwrap_or_else(|| format!("列 {}", column(i)))
        };
        for (i, value) in cells.iter().enumerate() {
            if value.is_empty()
                || (!self.wanted.is_empty() && !self.wanted.contains(&name(i).to_lowercase()))
            {
                continue;
            }
            let spans: Vec<_> = pattern
                .find_iter(value)
                .take(512)
                .map(|m| Span {
                    start: m.start(),
                    end: m.end(),
                })
                .collect();
            if spans.is_empty() {
                continue;
            }
            let detail: Vec<_> = cells
                .iter()
                .enumerate()
                .filter(|(j, s)| *j != i && !s.is_empty())
                .take(16)
                .map(|(j, s)| (clip(&name(j), 96), clip(s, 300)))
                .collect();
            let cell = Cell {
                sheet: self.sheet.clone(),
                field: clip(&name(i), 180),
                address: format!("{}{number}", column(i)),
                detail,
            };
            let row = Row {
                path: self.path.clone(),
                number: number as u64,
                hit: true,
                parts: split_line(value, spans),
                cell: Some(cell),
            };
            self.bytes += serde_json::to_vec(&row).map_err(err)?.len();
            if self.hits >= MAX_HITS || self.bytes > MAX_BYTES {
                self.result.limited = true;
                return Ok(false);
            }
            self.hits += 1;
            self.batch.push(row);
            if (self.hits == 1 || self.batch.len() >= 64)
                && !(self.send)(std::mem::take(&mut self.batch))
            {
                return Err("窗口已关闭".into());
            }
        }
        Ok(true)
    }
    fn read(&mut self, path: &Path) -> Result<(), String> {
        if matches!(ext(path).as_str(), "csv" | "tsv") {
            if !self.sheet("") {
                return Ok(());
            }
            let mut reader = csv_file(path, self.q.gbk)?;
            for (i, record) in reader.records().enumerate() {
                let record = record.map_err(err)?;
                let cells: Vec<_> = record.iter().map(str::to_string).collect();
                if !self.row(i + 1, &cells)? {
                    break;
                }
            }
            return Ok(());
        }
        let mut book = open_workbook_auto(path).map_err(err)?;
        for sheet in book.sheet_names() {
            if self.stop() {
                break;
            }
            if !self.sheet(&sheet) {
                continue;
            }
            // XLSX is streamed by cell, including sparse rows. Do not allocate an entire rectangular grid.
            if let Sheets::Xlsx(xlsx) = &mut book {
                let mut reader = match xlsx.worksheet_cells_reader(&sheet) {
                    Ok(r) => r,
                    Err(e) => {
                        self.problem(format!("{} · {sheet}  {e}", self.path));
                        continue;
                    }
                };
                let mut line = Vec::new();
                let mut number = 0;
                let mut pass = true;
                while let Some(cell) = reader.next_cell().map_err(err)? {
                    let (r, c) = cell.get_position();
                    let row = r as usize + 1;
                    if number != row {
                        if number != 0 && !self.row(number, &line)? {
                            pass = false;
                            break;
                        }
                        number = row;
                        line.clear();
                    }
                    if c >= 16384 {
                        return Err("无效的 Excel 列号".into());
                    }
                    let i = c as usize;
                    if line.len() <= i {
                        line.resize(i + 1, String::new())
                    }
                    line[i] = Data::from(cell.get_value().clone()).to_string();
                }
                if pass && number != 0 {
                    self.row(number, &line)?;
                }
            } else {
                let range = match book.worksheet_range(&sheet) {
                    Ok(r) => r,
                    Err(e) => {
                        self.problem(format!("{} · {sheet}  {e}", self.path));
                        continue;
                    }
                };
                let Some((r, c)) = range.start() else {
                    continue;
                };
                for (i, record) in range.rows().enumerate() {
                    let mut line = vec![String::new(); c as usize];
                    line.extend(record.iter().map(ToString::to_string));
                    if !self.row(r as usize + i + 1, &line)? {
                        break;
                    }
                }
            }
        }
        Ok(())
    }
    fn walk(&mut self) -> Result<(), String> {
        let root = Path::new(&self.q.root);
        if !root.exists() {
            return Err("文件或文件夹不存在，请重新选择".into());
        }
        let single = root.is_file();
        if single && !supported(root) {
            return Err("请选择 CSV、TSV 或 Excel 文件".into());
        }
        let mut walk = WalkBuilder::new(root);
        walk.standard_filters(!self.q.ignored)
            .hidden(!self.q.hidden)
            .follow_links(false);
        if !single {
            let mut rules = OverrideBuilder::new(root);
            for (globs, negative) in [(&self.q.include, false), (&self.q.exclude, true)] {
                for g in globs
                    .split([',', '，', ';', '；'])
                    .map(str::trim)
                    .filter(|g| !g.is_empty())
                {
                    let glob = g.trim_start_matches('!').replace('\\', "/");
                    rules
                        .add(&format!("{}{glob}", if negative { "!" } else { "" }))
                        .map_err(err)?;
                }
            }
            rules.add("!.git").map_err(err)?;
            walk.overrides(rules.build().map_err(err)?);
        }
        for entry in walk.build() {
            if self.stop() {
                break;
            }
            let file = match entry {
                Ok(f) => f,
                Err(e) => {
                    self.problem(err(e));
                    continue;
                }
            };
            let path = file.path();
            if !file.file_type().is_some_and(|t| t.is_file()) || !supported(path) {
                continue;
            }
            if self.pattern.is_none() && self.schema.files >= 30 {
                self.schema.partial = true;
                break;
            }
            self.schema.files += 1;
            self.path = if single {
                path.file_name().unwrap().to_string_lossy().to_string()
            } else {
                path.strip_prefix(root)
                    .unwrap_or(path)
                    .to_string_lossy()
                    .to_string()
            };
            if let Err(e) = self.read(path) {
                if single {
                    return Err(format!("无法读取 {}，{e}", self.path));
                }
                self.problem(format!("{}  {e}", self.path));
            }
        }
        if self.failed > 3 {
            self.result
                .warning
                .push_str(&format!("\n共 {} 个读取问题", self.failed))
        }
        if !self.runner.stopped() {
            if self.schema.files == 0 {
                return Err("未找到 CSV 或 Excel 文件，请检查路径和筛选条件".into());
            }
            if self.eligible == 0 && self.pattern.is_some() && self.failed == 0 {
                self.result.warning =
                    "没有找到对应的表头、字段或工作表，请检查名称和表头行。".into()
            }
        }
        self.schema.warning = self.result.warning.clone();
        if !self.batch.is_empty() {
            (self.send)(std::mem::take(&mut self.batch));
        }
        Ok(())
    }
}

pub fn run(
    q: &Query,
    runner: &Runner,
    inspect: bool,
    mut send: impl FnMut(Vec<Row>) -> bool,
) -> Result<(Summary, Schema), String> {
    let pattern = if inspect {
        None
    } else {
        if q.term.is_empty() {
            return Err("请输入搜索内容".into());
        }
        let mut s = if q.regex {
            q.term.clone()
        } else {
            regex::escape(&q.term)
        };
        if q.word {
            s = format!(r"\b(?:{s})\b")
        }
        if q.exact {
            s = format!(r"\A(?:{s})\z")
        }
        Some(
            RegexBuilder::new(&s)
                .case_insensitive(!q.sensitive)
                .build()
                .map_err(err)?,
        )
    };
    let wanted = q
        .column
        .split([',', '，'])
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_lowercase)
        .collect();
    let mut scan = Scan {
        q,
        runner,
        pattern,
        send: &mut send,
        result: Summary::default(),
        schema: Schema::default(),
        batch: vec![],
        hits: 0,
        bytes: 0,
        eligible: 0,
        path: String::new(),
        sheet: String::new(),
        header: vec![],
        wanted,
        failed: 0,
    };
    scan.walk()?;
    Ok((scan.result, scan.schema))
}
