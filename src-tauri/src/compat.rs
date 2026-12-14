use super::{engine, table, Query, Runner};
use serde_json::{json, Value};
use std::{
    env, fs,
    io::{BufRead, BufReader, Write},
    path::PathBuf,
    process::{Command, Stdio},
    sync::Arc,
    thread,
};

pub fn dir() -> PathBuf {
    #[cfg(feature = "smoke")]
    if let Some(p) = env::var_os("LIGHTSEARCH_TEST_DIR") {
        return PathBuf::from(p);
    }
    PathBuf::from(env::var_os("LOCALAPPDATA").expect("LOCALAPPDATA"))
        .join("com.lightsearch.desktop")
}

fn request(cmd: &str, args: Value, runner: &Runner) -> Result<Value, String> {
    match cmd {
        "recent" => {
            super::startup("Windows");
            Ok(super::recent())
        }
        "history" => {
            super::history(args)?;
            Ok(Value::Null)
        }
        "search" | "schema" => {
            let q: Query = serde_json::from_value(args).map_err(|e| e.to_string())?;
            let mut rows = vec![];
            let accept = |batch: Vec<engine::Row>| {
                rows.extend(batch);
                true
            };
            let report = if cmd == "schema" || q.table {
                let (report, schema) = table::run(&q, runner, cmd == "schema", accept)?;
                if cmd == "schema" {
                    return Ok(json!(schema));
                }
                report
            } else {
                let exe = engine::install(&dir().join("engine")).map_err(|e| e.to_string())?;
                engine::search(&exe, q, runner, accept)?
            };
            Ok(json!({"report":report,"rows":rows}))
        }
        #[cfg(feature = "smoke")]
        "testdone" => {
            fs::write(dir().join("result.json"), args.as_str().unwrap()).unwrap();
            Ok(Value::Null)
        }
        _ => Err("未知操作".into()),
    }
}

// A private pair of pipes keeps the native window usable even while WebView2 is blocked.
pub fn serve() -> std::io::Result<()> {
    let base = dir().join("ui");
    fs::create_dir_all(&base)?;
    let bytes = include_bytes!(concat!(env!("OUT_DIR"), "/LightSearch.UI.exe"));
    let path = base.join("LightSearch.UI.exe");
    if fs::read(&path).ok().as_deref() != Some(bytes) {
        let tmp = base.join(format!("{}.tmp", std::process::id()));
        fs::write(&tmp, bytes)?;
        fs::rename(&tmp, &path)?;
    }
    let mut cmd = Command::new(path);
    #[cfg(feature = "smoke")]
    cmd.arg(dir().join("示例"));
    let mut child = cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).spawn()?;
    let out = child.stdout.take().unwrap();
    let mut input = child.stdin.take().unwrap();
    let runner = Arc::new(Runner::default());
    let (tx, rx) = std::sync::mpsc::channel::<String>();
    let worker = runner.clone();
    thread::spawn(move || {
        for line in rx {
            let Ok(v) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            let cmd = v["cmd"].as_str().unwrap_or("");
            let result = match request(cmd, v["args"].clone(), &worker) {
                Ok(data) => json!({"data":data}),
                Err(e) => json!({"error":e}),
            };
            if writeln!(&mut input, "{result}").is_err() {
                break;
            }
        }
    });
    for line in BufReader::new(out).lines() {
        let line = line?;
        if line == "cancel" {
            runner.cancel();
            continue;
        }
        runner.begin();
        if tx.send(line).is_err() {
            break;
        }
    }
    runner.cancel();
    child.wait()?;
    Ok(())
}
