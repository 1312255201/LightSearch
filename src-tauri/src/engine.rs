use serde::{Deserialize, Serialize};
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::{
    fs,
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
    thread,
};

const RG: &[u8] = include_bytes!("../../vendor/ripgrep-16.0.0-x86_64-pc-windows-msvc/rg.exe");
pub const MAX_HITS: usize = 5000;
pub const MAX_BYTES: usize = 12 * 1024 * 1024;

pub fn install(dir: &Path) -> std::io::Result<PathBuf> {
    fs::create_dir_all(dir)?;
    let path = dir.join("rg-16.0.0.exe");
    if fs::read(&path).ok().as_deref() != Some(RG) {
        let tmp = dir.join(format!("rg-{}.tmp", std::process::id()));
        fs::write(&tmp, RG)?;
        if let Err(err) = fs::rename(&tmp, &path) {
            let _ = fs::remove_file(tmp);
            if fs::read(&path).ok().as_deref() != Some(RG) {
                return Err(err);
            }
        }
    }
    Ok(path)
}

#[derive(Deserialize, Default, Clone)]
#[serde(default)]
pub struct Query {
    pub root: String,
    pub term: String,
    pub sensitive: bool,
    pub word: bool,
    pub regex: bool,
    pub include: String,
    pub exclude: String,
    pub hidden: bool,
    pub ignored: bool,
    pub gbk: bool,
    pub table: bool,
    pub column: String,
    pub sheet: String,
    pub header: usize,
    pub exact: bool,
}

#[derive(Default)]
pub struct Runner(Mutex<Option<Child>>, std::sync::atomic::AtomicBool);

impl Runner {
    pub fn begin(&self) {
        self.1.store(false, std::sync::atomic::Ordering::Relaxed);
    }
    pub fn stopped(&self) -> bool {
        self.1.load(std::sync::atomic::Ordering::Relaxed)
    }
    pub fn cancel(&self) {
        self.1.store(true, std::sync::atomic::Ordering::Relaxed);
        if let Some(child) = self.0.lock().unwrap().as_mut() {
            let _ = child.kill();
        }
    }
}

fn command(rg: &Path, q: &Query) -> Result<Command, String> {
    if q.term.is_empty() {
        return Err("请输入搜索内容".into());
    }
    if !Path::new(&q.root).is_dir() {
        return Err("文件夹不存在或无法访问，请重新选择".into());
    }
    let mut cmd = Command::new(rg);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    cmd.current_dir(&q.root)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    cmd.args([
        "--no-config",
        "--json",
        "--line-buffered",
        "--context",
        "2",
        "--color",
        "never",
    ]);
    cmd.arg(if q.sensitive {
        "--case-sensitive"
    } else {
        "--ignore-case"
    });
    if !q.regex {
        cmd.arg("--fixed-strings");
    }
    if q.word {
        cmd.arg("--word-regexp");
    }
    if q.hidden {
        cmd.arg("--hidden");
    }
    if q.ignored {
        cmd.arg("--no-ignore");
    }
    if q.gbk {
        cmd.args(["--encoding", "gb18030"]);
    }
    for (patterns, negative) in [(&q.include, false), (&q.exclude, true)] {
        for glob in patterns
            .split([',', '，', ';', '；', '\n'])
            .map(str::trim)
            .filter(|g| !g.is_empty())
        {
            let mut glob = glob.trim_start_matches('!').replace('\\', "/");
            if glob.is_empty() {
                continue;
            }
            if glob.ends_with('/') {
                glob.push_str("**");
            }
            if negative {
                glob.insert(0, '!');
            }
            cmd.arg("--glob").arg(glob);
        }
    }
    cmd.args(["--glob", "!.git", "-e", &q.term, "--", "."]);
    Ok(cmd)
}

#[derive(Deserialize)]
struct Event {
    #[serde(rename = "type")]
    kind: String,
    data: Data,
}
#[derive(Deserialize)]
struct Data {
    path: Option<Field>,
    lines: Option<Field>,
    line_number: Option<u64>,
    #[serde(default)]
    submatches: Vec<Span>,
}
#[derive(Deserialize)]
struct Field {
    text: Option<String>,
}
#[derive(Deserialize)]
pub struct Span {
    pub start: usize,
    pub end: usize,
}
#[derive(Serialize, Debug)]
pub struct Row {
    pub path: String,
    pub number: u64,
    pub hit: bool,
    pub parts: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cell: Option<Cell>,
}
#[derive(Serialize, Debug)]
pub struct Cell {
    pub sheet: String,
    pub field: String,
    pub address: String,
    pub detail: Vec<(String, String)>,
}
#[derive(Serialize, Default, Debug)]
pub struct Summary {
    pub limited: bool,
    pub warning: String,
    pub skipped: bool,
}

// ripgrep offsets count UTF-8 bytes. Split in Rust before JS converts text to UTF-16.
pub fn split_line(line: &str, spans: Vec<Span>) -> Vec<String> {
    let line = line.trim_end_matches(['\n', '\r']);
    let mut start = spans
        .first()
        .map_or(0, |s| s.start.saturating_sub(240))
        .min(line.len());
    while !line.is_char_boundary(start) {
        start -= 1;
    }
    let mut end = (start + 2400).min(line.len());
    while !line.is_char_boundary(end) {
        end -= 1;
    }
    let mut parts = vec![if start > 0 {
        "…".into()
    } else {
        String::new()
    }];
    let mut pos = start;
    for span in spans {
        if span.start >= end {
            break;
        }
        let right = span.end.min(end);
        if span.start < pos
            || right <= span.start
            || !line.is_char_boundary(span.start)
            || !line.is_char_boundary(right)
        {
            continue;
        }
        parts.last_mut().unwrap().push_str(&line[pos..span.start]);
        parts.push(line[span.start..right].to_owned());
        parts.push(String::new());
        pos = right;
    }
    parts.last_mut().unwrap().push_str(&line[pos..end]);
    if end < line.len() {
        parts.last_mut().unwrap().push('…');
    }
    parts
}

pub fn search(
    rg: &Path,
    q: Query,
    runner: &Runner,
    mut send: impl FnMut(Vec<Row>) -> bool,
) -> Result<Summary, String> {
    let mut cmd = command(rg, &q)?;
    let (out, err) = {
        let mut slot = runner.0.lock().unwrap();
        if slot.is_some() {
            return Err("请先停止当前搜索".into());
        }
        let mut child = cmd.spawn().map_err(|e| format!("无法启动 ripgrep，{e}"))?;
        let pair = (child.stdout.take().unwrap(), child.stderr.take().unwrap());
        *slot = Some(child);
        pair
    };
    let errors = thread::spawn(move || {
        let mut err = BufReader::new(err);
        let mut bytes = vec![];
        let _ = err.by_ref().take(4096).read_to_end(&mut bytes);
        let _ = std::io::copy(&mut err, &mut std::io::sink());
        String::from_utf8_lossy(&bytes).trim().to_string()
    });
    let mut report = Summary::default();
    let mut batch = Vec::with_capacity(100);
    let mut hits = 0;
    let mut size = 0;
    let mut reader = BufReader::new(out);
    let mut buf = vec![];
    let result = (|| -> Result<(), String> {
        loop {
            buf.clear();
            let bytes = reader
                .by_ref()
                .take(4 * 1024 * 1024)
                .read_until(b'\n', &mut buf)
                .map_err(|e| e.to_string())?;
            if bytes == 0 {
                break;
            }
            if buf.last() != Some(&b'\n') {
                reader.skip_until(b'\n').map_err(|e| e.to_string())?;
                report.skipped = true;
                continue;
            }
            let event: Event =
                serde_json::from_slice(&buf).map_err(|e| format!("读取搜索结果失败，{e}"))?;
            let hit = event.kind == "match";
            if !hit && event.kind != "context" {
                continue;
            }
            let d = event.data;
            let (Some(path), Some(line)) =
                (d.path.and_then(|f| f.text), d.lines.and_then(|f| f.text))
            else {
                report.skipped = true;
                continue;
            };
            hits += usize::from(hit);
            size += bytes;
            if hits > MAX_HITS || size > MAX_BYTES {
                report.limited = true;
                break;
            }
            batch.push(Row {
                cell: None,
                path: path
                    .trim_start_matches(".\\")
                    .trim_start_matches("./")
                    .to_string(),
                number: d.line_number.unwrap_or_default(),
                hit,
                parts: split_line(&line, d.submatches),
            });
            if (batch.len() >= 100 || (hit && hits == 1)) && !send(std::mem::take(&mut batch)) {
                return Err("窗口已关闭".into());
            }
        }
        Ok(())
    })();
    if !batch.is_empty() {
        send(batch);
    }
    let mut child = runner.0.lock().unwrap().take().unwrap();
    if result.is_err() || report.limited {
        let _ = child.kill();
    }
    drop(reader);
    let status = child.wait().map_err(|e| e.to_string())?;
    let warning = errors.join().unwrap_or_default();
    result?;
    if !report.limited && !status.success() && status.code() != Some(1) && hits == 0 {
        return Err(if warning.is_empty() {
            "搜索已中断".into()
        } else {
            warning
        });
    }
    report.warning = warning;
    Ok(report)
}
