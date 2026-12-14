#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod compat;
mod engine;
mod table;
#[cfg(test)]
mod tests;
use engine::{Query, Row, Runner, Summary};
use std::sync::atomic::{AtomicU8, Ordering};
use std::time::{Duration, Instant};
use std::{
    path::{Component, Path, PathBuf},
    process::Command,
};
use tauri::{ipc::Channel, AppHandle, Manager, State};
static WINDOW: AtomicU8 = AtomicU8::new(0);
static START: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();

fn startup(mode: &str) {
    let base = compat::dir();
    if std::fs::create_dir_all(&base).is_ok() {
        let _ = std::fs::write(
            base.join("startup.log"),
            format!(
                "{}  {} ms",
                mode,
                START.get().unwrap().elapsed().as_millis()
            ),
        );
    }
}

#[tauri::command]
fn recent() -> serde_json::Value {
    std::fs::read(compat::dir().join("history.json"))
        .ok()
        .and_then(|v| serde_json::from_slice(&v).ok())
        .unwrap_or(serde_json::json!([]))
}
#[tauri::command]
fn history(recent: serde_json::Value) -> Result<(), String> {
    if !recent.as_array().is_some_and(|a| a.len() <= 12) {
        return Err("无效的搜索记录".into());
    }
    let base = compat::dir();
    std::fs::create_dir_all(&base).map_err(|e| e.to_string())?;
    std::fs::write(base.join("history.json"), recent.to_string()).map_err(|e| e.to_string())
}

#[tauri::command]
fn ready(window: tauri::WebviewWindow) {
    if WINDOW
        .compare_exchange(0, 1, Ordering::SeqCst, Ordering::SeqCst)
        .is_ok()
        || WINDOW.load(Ordering::SeqCst) == 1
    {
        let _ = window.show();
        let _ = window.set_focus();
        startup("Tauri");
    }
}

fn fallback() {
    if WINDOW
        .compare_exchange(0, 2, Ordering::SeqCst, Ordering::SeqCst)
        .is_ok()
    {
        if let Err(e) = compat::serve() {
            rfd::MessageDialog::new()
                .set_title("轻搜")
                .set_description(format!("无法打开兼容窗口，{e}"))
                .show();
        }
        std::process::exit(0);
    }
}

#[derive(serde::Serialize)]
#[serde(untagged)]
enum Message {
    Batch(Vec<Row>),
    Finished(Summary),
}

#[tauri::command]
async fn search(app: AppHandle, query: Query, channel: Channel<Message>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let runner = app.state::<Runner>();
        runner.begin();
        if query.table {
            let (report, _) = table::run(&query, &runner, false, |rows| {
                channel.send(Message::Batch(rows)).is_ok()
            })?;
            return channel
                .send(Message::Finished(report))
                .map_err(|e| e.to_string());
        }
        let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
        let rg =
            engine::install(&dir.join("engine")).map_err(|e| format!("无法准备搜索引擎，{e}"))?;
        let report = engine::search(&rg, query, &app.state::<Runner>(), |rows| {
            channel.send(Message::Batch(rows)).is_ok()
        })?;
        channel
            .send(Message::Finished(report))
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn schema(app: AppHandle, query: Query) -> Result<table::Schema, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let runner = app.state::<Runner>();
        runner.begin();
        table::run(&query, &runner, true, |_| true).map(|(_, s)| s)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn cancel(runner: State<Runner>) {
    runner.cancel();
}

#[tauri::command]
fn reveal(root: String, path: String) -> Result<(), String> {
    let relative = Path::new(&path);
    let root = PathBuf::from(root);
    if !root.is_absolute()
        || !relative
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
    {
        return Err("无效的文件路径".to_string());
    }
    let file = if root.is_file() && root.file_name() == relative.file_name() {
        root
    } else {
        root.join(relative)
    };
    if !file.is_file() {
        return Err("找不到这个文件，可能已被移动".into());
    }
    Command::new("explorer.exe")
        .arg("/select,")
        .arg(file)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(feature = "smoke")]
#[tauri::command]
fn smoke_done(app: AppHandle, message: String) {
    let file = PathBuf::from(std::env::var("LIGHTSEARCH_TEST_DIR").unwrap()).join("result.json");
    std::fs::write(file, &message).unwrap();
    app.exit(if message == "ok" { 0 } else { 1 });
}

#[cfg(feature = "smoke")]
fn log_event(name: &str) {
    use std::io::Write;
    let dir = PathBuf::from(std::env::var("LIGHTSEARCH_TEST_DIR").unwrap());
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("events.txt"))
        .unwrap();
    writeln!(file, "{:?} {name}", std::time::SystemTime::now()).unwrap();
}
fn main() {
    START.get_or_init(Instant::now);
    #[cfg(feature = "smoke")]
    log_event("start");
    let force = std::env::args().any(|a| a == "--tauri");
    if !force {
        let slow = std::fs::read_to_string(compat::dir().join("startup.log"))
            .unwrap_or_default()
            .starts_with("Windows");
        if std::env::args().any(|a| a == "--compat") || (slow && !cfg!(debug_assertions)) {
            fallback()
        }
        if !cfg!(debug_assertions) {
            std::thread::spawn(|| {
                std::thread::sleep(Duration::from_secs(3));
                fallback()
            });
        }
    }
    let builder = tauri::Builder::default();
    #[cfg(feature = "smoke")]
    let builder = builder
        .setup(|app| {
            log_event("setup");
            let _ = app;
            Ok(())
        })
        .on_page_load(|webview, payload| {
            log_event(&format!("page {:?} {}", payload.event(), payload.url()));
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished)
                && WINDOW.load(Ordering::SeqCst) != 2
            {
                let dir =
                    serde_json::to_string(&std::env::var("LIGHTSEARCH_TEST_DIR").unwrap()).unwrap();
                webview
                    .eval(format!(
                        "window.testDir = {dir}; {}",
                        include_str!("../../tests/smoke.js")
                    ))
                    .unwrap();
            }
        })
        .invoke_handler(tauri::generate_handler![
            search, schema, cancel, reveal, ready, recent, history, smoke_done
        ]);
    #[cfg(not(feature = "smoke"))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        search, schema, cancel, reveal, ready, recent, history
    ]);
    let result = builder
        .plugin(tauri_plugin_dialog::init())
        .manage(Runner::default())
        .on_window_event(|win, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                win.state::<Runner>().cancel();
            }
        })
        .run(tauri::generate_context!());
    if result.is_err() && !force {
        fallback();
        if WINDOW.load(Ordering::SeqCst) == 2 {
            std::thread::park()
        }
    }
}
