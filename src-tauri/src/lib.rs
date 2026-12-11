//! Mindora desktop shell.
//!
//! Responsibilities (and only these): native window/menu lifecycle,
//! single-instance enforcement, locating the OS application-data directory,
//! supervising the bundled Node.js sidecar that runs the existing Express
//! backend, and handing the renderer a loopback URL + per-launch session
//! token through one restricted command. All business logic, SQLite access,
//! migrations, AI, MCP, and backups stay in the Node backend — Rust never
//! touches application data semantics.

use serde::Serialize;
use serde_json::Value;
use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

#[cfg(all(windows, target_arch = "x86_64"))]
const NODE_BIN: &str = "mindora-node-x86_64-pc-windows-msvc.exe";
#[cfg(all(windows, target_arch = "aarch64"))]
const NODE_BIN: &str = "mindora-node-aarch64-pc-windows-msvc.exe";
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
const NODE_BIN: &str = "mindora-node-x86_64-unknown-linux-gnu";
#[cfg(all(target_os = "linux", target_arch = "aarch64"))]
const NODE_BIN: &str = "mindora-node-aarch64-unknown-linux-gnu";
#[cfg(all(target_os = "macos", target_arch = "x86_64"))]
const NODE_BIN: &str = "mindora-node-x86_64-apple-darwin";
#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
const NODE_BIN: &str = "mindora-node-aarch64-apple-darwin";
#[cfg(not(any(
    all(windows, any(target_arch = "x86_64", target_arch = "aarch64")),
    all(target_os = "linux", any(target_arch = "x86_64", target_arch = "aarch64")),
    all(target_os = "macos", any(target_arch = "x86_64", target_arch = "aarch64"))
)))]
const NODE_BIN: &str = "mindora-node";

/// Tauri strips the target-triple suffix from externalBin binaries in the
/// installed layout (e.g. `mindora-node.exe` next to the app executable),
/// while the prepared source file in `src-tauri/binaries/` carries the full
/// triple-suffixed name. Resolve both.
#[cfg(windows)]
const NODE_BIN_PLAIN: &str = "mindora-node.exe";
#[cfg(not(windows))]
const NODE_BIN_PLAIN: &str = "mindora-node";

#[derive(Clone, Serialize, Debug, PartialEq)]
pub struct BackendConnection {
    #[serde(rename = "baseUrl")]
    pub base_url: String,
    #[serde(rename = "sessionToken")]
    pub session_token: String,
    pub port: u16,
}

pub struct BackendState {
    child: Mutex<Option<Child>>,
    connection: Mutex<Option<BackendConnection>>,
}

impl BackendState {
    fn new() -> Self {
        Self { child: Mutex::new(None), connection: Mutex::new(None) }
    }
}

static SHUTTING_DOWN: AtomicBool = AtomicBool::new(false);

// ---------------------------------------------------------------------------
// Path resolution
// ---------------------------------------------------------------------------

/// Tauri resource/exe resolution on Windows yields verbatim (`\\?\`-prefixed)
/// paths. Node/libuv exits silently when handed such a module path, so strip
/// the prefix before spawning the sidecar or using paths as arguments.
fn plain_path(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{rest}"));
    }
    if let Some(rest) = text.strip_prefix(r"\\?\") {
        return PathBuf::from(rest);
    }
    path.to_path_buf()
}

fn exe_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
        .unwrap_or_else(|| PathBuf::from("."))
}

fn first_existing(candidates: &[PathBuf]) -> Option<PathBuf> {
    candidates.iter().find(|p| p.exists()).cloned()
}

fn resolve_node_binary(app: &AppHandle) -> Result<PathBuf, String> {
    if let Ok(override_path) = std::env::var("MINDORA_NODE_PATH") {
        let p = PathBuf::from(override_path);
        if p.exists() {
            return Ok(plain_path(&p));
        }
        return Err(format!("MINDORA_NODE_PATH does not exist: {}", p.display()));
    }
    let resource_dir = app.path().resource_dir().unwrap_or_else(|_| PathBuf::from("."));
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    let candidates = vec![
        exe_dir().join(NODE_BIN_PLAIN),
        exe_dir().join(NODE_BIN),
        resource_dir.join(NODE_BIN_PLAIN),
        resource_dir.join(NODE_BIN),
        resource_dir.join("binaries").join(NODE_BIN_PLAIN),
        resource_dir.join("binaries").join(NODE_BIN),
        cwd.join("src-tauri").join("binaries").join(NODE_BIN),
        cwd.join("binaries").join(NODE_BIN),
    ];
    first_existing(&candidates)
        .map(|p| plain_path(&p))
        .ok_or_else(|| {
            format!(
                "Bundled Node runtime ({}) not found. Run `npm run desktop:prepare` first. Tried: {}",
                NODE_BIN,
                candidates.iter().map(|p| p.display().to_string()).collect::<Vec<_>>().join(", ")
            )
        })
}

fn resolve_server_entry(app: &AppHandle, file: &str) -> Result<PathBuf, String> {
    if let Ok(override_path) = std::env::var("MINDORA_SERVER_ENTRY") {
        let candidate = Path::new(&override_path).join(file);
        if candidate.exists() {
            return Ok(plain_path(&candidate));
        }
        if Path::new(&override_path).exists() && override_path.ends_with(file) {
            return Ok(plain_path(Path::new(&override_path)));
        }
    }
    let resource_dir = app.path().resource_dir().unwrap_or_else(|_| PathBuf::from("."));
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    let candidates = vec![
        resource_dir.join("dist-server").join(file),
        exe_dir().join("dist-server").join(file),
        cwd.join("dist-server").join(file),
    ];
    first_existing(&candidates)
        .map(|p| plain_path(&p))
        .ok_or_else(|| {
            format!(
                "Backend bundle {} not found. Run `npm run build` first. Tried: {}",
                file,
                candidates.iter().map(|p| p.display().to_string()).collect::<Vec<_>>().join(", ")
            )
        })
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    // Local (non-roaming) app data: the SQLite database and attachments are
    // per-machine, high-volume data and must not roam or sync.
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("Could not resolve local application data directory: {e}"))?;
    for sub in ["database", "attachments", "backups", "logs", "recovery", "configuration"] {
        fs::create_dir_all(dir.join(sub)).map_err(|e| format!("Could not create {}: {e}", dir.join(sub).display()))?;
    }
    Ok(dir)
}

fn db_path(data: &Path) -> PathBuf {
    data.join("database").join("mindora.sqlite")
}

fn backend_log_path(data: &Path) -> PathBuf {
    data.join("logs").join("backend.log")
}

fn append_log(data: &Path, line: &str) {
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(backend_log_path(data)) {
        let _ = writeln!(file, "{line}");
    }
}

/// One-time, first-run import of an existing browser/dev Mindora database.
/// Copies (never moves or deletes) the source SQLite file — including any
/// WAL sidecars — only when the desktop database does not exist yet.
fn import_legacy_database_once(data: &Path) {
    let target = db_path(data);
    if target.exists() {
        return;
    }
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(p) = std::env::var("MINDORA_LEGACY_DB") {
        candidates.push(PathBuf::from(p));
    }
    if let Ok(dir) = std::env::var("MINDORA_LEGACY_DATA_DIR") {
        let base = PathBuf::from(&dir);
        candidates.push(base.join("mindora.sqlite"));
        candidates.push(base.join("database").join("mindora.sqlite"));
    }
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    candidates.push(cwd.join("data").join("mindora.sqlite"));
    candidates.push(exe_dir().join("data").join("mindora.sqlite"));
    if let Some(source) = first_existing(&candidates) {
        if source.canonicalize().ok() == target.canonicalize().ok() && target.exists() {
            return;
        }
        append_log(data, &format!("First-run: importing existing Mindora database from {}", source.display()));
        for suffix in ["", "-wal", "-shm"] {
            let src = PathBuf::from(format!("{}{suffix}", source.display()));
            if src.exists() {
                let dst = PathBuf::from(format!("{}{suffix}", target.display()));
                if let Err(e) = fs::copy(&src, &dst) {
                    append_log(data, &format!("Legacy import copy failed for {}: {e}", src.display()));
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Minimal loopback HTTP (health + graceful shutdown). No HTTP client needed.
// ---------------------------------------------------------------------------

fn http_request(port: u16, method: &str, path: &str, token: &str) -> Option<u16> {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let request = format!(
        "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nx-mindora-token: {token}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    );
    stream.write_all(request.as_bytes()).ok()?;
    let mut raw = String::new();
    stream.read_to_string(&mut raw).ok()?;
    parse_http_status(&raw)
}

fn parse_http_status(raw: &str) -> Option<u16> {
    let first = raw.lines().next()?;
    first.split_whitespace().nth(1)?.parse::<u16>().ok()
}

fn parse_ready_line(line: &str) -> Option<u16> {
    let value: Value = serde_json::from_str(line).ok()?;
    if value.get("type")?.as_str()? != "ready" {
        return None;
    }
    if value.get("protocol")?.as_u64()? != 1 {
        return None;
    }
    value.get("port")?.as_u64().and_then(|p| u16::try_from(p).ok())
}

fn random_token() -> String {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("OS random source unavailable");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

// ---------------------------------------------------------------------------
// Sidecar lifecycle
// ---------------------------------------------------------------------------

fn start_backend(app: AppHandle) -> Result<BackendConnection, String> {
    let state = app.state::<BackendState>();
    let data = data_dir(&app)?;
    import_legacy_database_once(&data);
    let node = resolve_node_binary(&app)?;
    let entry = resolve_server_entry(&app, "index.js")?;
    let token = random_token();

    // Stop any previous instance before spawning a new one.
    shutdown_backend_inner(&app);

    let mut command = Command::new(&node);
    command
        .arg(&entry)
        .env("MINDORA_DESKTOP", "1")
        .env("MINDORA_SESSION_TOKEN", &token)
        .env("MINDORA_DATA_DIR", &data)
        .env("MINDORA_DB_PATH", db_path(&data))
        .env_remove("PORT")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(parent) = entry.parent().and_then(|p| p.parent()) {
        command.current_dir(parent);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    append_log(&data, &format!("Starting backend: {} {}", node.display(), entry.display()));
    let mut child = command.spawn().map_err(|e| format!("Failed to start bundled backend: {e}"))?;

    let stdout = child.stdout.take().expect("stdout piped");
    let stderr = child.stderr.take().expect("stderr piped");

    // stderr -> persistent log file (+ console in dev builds).
    let log_data = data.clone();
    std::thread::spawn(move || {
        let reader = BufReader::new(stderr);
        for line in reader.lines().map_while(Result::ok) {
            append_log(&log_data, &format!("[backend] {line}"));
            eprintln!("[backend] {line}");
        }
    });

    *state.child.lock().map_err(|_| "state lock poisoned".to_string())? = Some(child);

    let app2 = app.clone();
    let token2 = token.clone();
    let port_holder = std::sync::Arc::new(Mutex::new(None::<u16>));
    let port_holder2 = port_holder.clone();
    let data2 = data.clone();
    std::thread::spawn(move || {
        let reader = BufReader::new(stdout);
        let mut lines = reader.lines();
        let mut port: Option<u16> = None;
        // First line(s) until the structured ready handshake.
        while let Some(Ok(line)) = lines.next() {
            if let Some(parsed) = parse_ready_line(&line) {
                port = Some(parsed);
                break;
            }
            append_log(&data2, &format!("[backend-stdout] {line}"));
        }
        let Some(port) = port else {
            append_log(&data2, "Backend exited before signaling readiness.");
            if !SHUTTING_DOWN.load(Ordering::SeqCst) {
                let _ = app2.emit("backend-down", "Backend exited during startup. See logs/backend.log");
            }
            return;
        };
        *port_holder2.lock().unwrap() = Some(port);
        // Health verification with the session token.
        let deadline = std::time::Instant::now() + Duration::from_secs(20);
        let mut healthy = false;
        while std::time::Instant::now() < deadline {
            if http_request(port, "GET", "/api/health", &token2) == Some(200) {
                healthy = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(200));
        }
        if !healthy {
            append_log(&data2, "Backend health check timed out.");
            if !SHUTTING_DOWN.load(Ordering::SeqCst) {
                let _ = app2.emit("backend-down", "Backend did not become healthy. See logs/backend.log");
            }
            return;
        }
        let connection = BackendConnection {
            base_url: format!("http://127.0.0.1:{port}"),
            session_token: token2.clone(),
            port,
        };
        {
            let state = app2.state::<BackendState>();
            *state.connection.lock().unwrap() = Some(connection.clone());
        }
        append_log(&data2, &format!("Backend ready on {}", connection.base_url));
        let _ = app2.emit("backend-ready", connection);
        // Consume remaining stdout (backend must keep it clean; log anything).
        for line in lines.map_while(Result::ok) {
            append_log(&data2, &format!("[backend-stdout] {line}"));
        }
        // stdout EOF => process ended.
        {
            let state = app2.state::<BackendState>();
            let mut guard = state.connection.lock().unwrap();
            if guard.as_ref().map(|c| c.port) == Some(port) {
                *guard = None;
            }
        }
        if !SHUTTING_DOWN.load(Ordering::SeqCst) {
            let _ = app2.emit("backend-down", "Backend stopped unexpectedly. Restart it from Settings or relaunch Mindora.");
        }
    });

    // Wait briefly for readiness so setup errors surface early; the renderer
    // also polls backend_connection, so a slow start still recovers.
    let deadline = std::time::Instant::now() + Duration::from_secs(20);
    loop {
        if let Some(conn) = state.connection.lock().map_err(|_| "state lock poisoned".to_string())?.clone() {
            return Ok(conn);
        }
        if std::time::Instant::now() >= deadline {
            return Err("Timed out waiting for the Mindora backend to start. See logs/backend.log in the app data folder.".to_string());
        }
        std::thread::sleep(Duration::from_millis(150));
    }
}

fn shutdown_backend_inner(app: &AppHandle) {
    let state = app.state::<BackendState>();
    let connection = state.connection.lock().unwrap().clone();
    if let Some(conn) = &connection {
        let _ = http_request(conn.port, "POST", "/api/desktop/shutdown", &conn.session_token);
    }
    if let Ok(mut guard) = state.child.lock() {
        if let Some(mut child) = guard.take() {
            let deadline = std::time::Instant::now() + Duration::from_secs(3);
            loop {
                match child.try_wait() {
                    Ok(Some(_)) => break,
                    Ok(None) => {
                        if std::time::Instant::now() >= deadline {
                            let _ = child.kill();
                            let _ = child.wait();
                            break;
                        }
                        std::thread::sleep(Duration::from_millis(100));
                    }
                    Err(_) => {
                        let _ = child.kill();
                        break;
                    }
                }
            }
        }
    }
    *state.connection.lock().unwrap() = None;
}

// ---------------------------------------------------------------------------
// Commands (the renderer's only native surface)
// ---------------------------------------------------------------------------

#[tauri::command]
fn backend_connection(state: State<'_, BackendState>) -> Result<BackendConnection, String> {
    state
        .connection
        .lock()
        .map_err(|_| "state lock poisoned".to_string())?
        .clone()
        .ok_or_else(|| "Backend is still starting".to_string())
}

#[tauri::command]
async fn restart_backend(app: AppHandle) -> Result<BackendConnection, String> {
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || start_backend(handle))
        .await
        .map_err(|e| format!("Restart task failed: {e}"))?
}

#[tauri::command]
fn mcp_config(app: AppHandle) -> Result<String, String> {
    let data = data_dir(&app)?;
    let node = resolve_node_binary(&app)?;
    let mcp_entry = resolve_server_entry(&app, "mcp-server.js")?;
    let config = serde_json::json!({
        "mcpServers": {
            "mindora": {
                "command": node.display().to_string(),
                "args": [mcp_entry.display().to_string()],
                "env": {
                    "MINDORA_DATA_DIR": data.display().to_string(),
                    "MINDORA_DB_PATH": db_path(&data).display().to_string()
                }
            }
        }
    });
    serde_json::to_string_pretty(&config).map_err(|e| e.to_string())
}

#[tauri::command]
async fn import_existing_database(app: AppHandle, path: String) -> Result<BackendConnection, String> {
    let source = PathBuf::from(&path);
    if !source.is_file() {
        return Err(format!("Selected file does not exist: {path}"));
    }
    let name = source.file_name().and_then(|n| n.to_str()).unwrap_or("");
    if !(name.ends_with(".sqlite") || name.ends_with(".db") || name.ends_with(".sqlite3")) {
        return Err("Please choose a Mindora SQLite database file (.sqlite).".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || -> Result<BackendConnection, String> {
        let app2 = app.clone();
        let data = data_dir(&app2)?;
        let target = db_path(&data);
        // Stop the backend, preserve any current desktop DB, then copy.
        shutdown_backend_inner(&app2);
        if target.exists() {
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let backup = data.join("recovery").join(format!("pre-import-{stamp}.sqlite"));
            let _ = fs::copy(&target, &backup);
            append_log(&data, &format!("Backed up current database to {} before import", backup.display()));
        }
        for suffix in ["", "-wal", "-shm"] {
            let src = PathBuf::from(format!("{}{suffix}", source.display()));
            let dst = PathBuf::from(format!("{}{suffix}", target.display()));
            if src.exists() {
                fs::copy(&src, &dst).map_err(|e| format!("Copy failed: {e}"))?;
            }
        }
        append_log(&data, &format!("Imported existing database from {}", source.display()));
        start_backend(app2)
    })
    .await
    .map_err(|e| format!("Import task failed: {e}"))?
}

#[tauri::command]
fn open_data_folder(app: AppHandle) -> Result<(), String> {
    let data = data_dir(&app)?;
    let mut cmd = if cfg!(target_os = "windows") {
        let mut c = Command::new("explorer");
        c.arg(&data);
        c
    } else if cfg!(target_os = "macos") {
        let mut c = Command::new("open");
        c.arg(&data);
        c
    } else {
        let mut c = Command::new("xdg-open");
        c.arg(&data);
        c
    };
    cmd.spawn().map_err(|e| format!("Could not open data folder: {e}"))?;
    Ok(())
}

#[tauri::command]
fn app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

// ---------------------------------------------------------------------------
// App entry
// ---------------------------------------------------------------------------

pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .manage(BackendState::new())
        .invoke_handler(tauri::generate_handler![
            backend_connection,
            restart_backend,
            mcp_config,
            import_existing_database,
            open_data_folder,
            app_version
        ])
        .setup(|app| {
            // Native application menu is a macOS convention. On Windows/Linux
            // it renders as an alien black bar under the title bar and the app
            // already exposes every action in its own chrome — so only macOS
            // gets a menu; other platforms get a clean single title bar.
            #[cfg(target_os = "macos")]
            {
                use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder};
                let handle = app.handle();
                let settings_item = MenuItemBuilder::with_id("open-settings", "Settings…").build(handle)?;
                let data_item = MenuItemBuilder::with_id("open-data-folder", "Open Data Folder…").build(handle)?;
                let about_item = MenuItemBuilder::with_id("about", "About Mindora").build(handle)?;
                let quit_item = MenuItemBuilder::with_id("quit-app", "Quit Mindora").accelerator("CmdOrCtrl+Q").build(handle)?;
                let reload_item = MenuItemBuilder::with_id("reload", "Reload").accelerator("CmdOrCtrl+R").build(handle)?;
                let app_menu = SubmenuBuilder::new(app, "Mindora")
                    .item(&about_item)
                    .separator()
                    .item(&settings_item)
                    .item(&data_item)
                    .separator()
                    .item(&quit_item)
                    .build()?;
                let edit_menu = SubmenuBuilder::new(app, "Edit")
                    .undo()
                    .redo()
                    .separator()
                    .cut()
                    .copy()
                    .paste()
                    .select_all()
                    .build()?;
                let view_menu = SubmenuBuilder::new(app, "View").item(&reload_item).build()?;
                let menu = MenuBuilder::new(app).item(&app_menu).item(&edit_menu).item(&view_menu).build()?;
                app.set_menu(menu)?;
            }

            // Start the backend without blocking window creation.
            let backend_app = app.handle().clone();
            std::thread::spawn(move || {
                if let Err(error) = start_backend(backend_app.clone()) {
                    let _ = backend_app.emit("backend-down", error);
                }
            });
            Ok(())
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open-settings" => {
                let _ = app.emit("menu-open-settings", ());
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.set_focus();
                }
            }
            "open-data-folder" => {
                let _ = open_data_folder(app.clone());
            }
            "about" => {
                use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
                let _ = app
                    .dialog()
                    .message(format!(
                        "Mindora {}\n\nLocal-first, object-centric knowledge workspace.\nOne object. Many lenses.",
                        env!("CARGO_PKG_VERSION")
                    ))
                    .title("About Mindora")
                    .kind(MessageDialogKind::Info)
                    .blocking_show();
            }
            "quit-app" => {
                app.exit(0);
            }
            "reload" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.eval("window.location.reload()");
                }
            }
            _ => {}
        });

    builder
        .build(tauri::generate_context!())
        .expect("error while building Mindora desktop app")
        .run(|app_handle, event| {
            if let tauri::RunEvent::ExitRequested { api, .. } = event {
                if SHUTTING_DOWN.swap(true, Ordering::SeqCst) {
                    return; // second pass: allow exit
                }
                api.prevent_exit();
                let handle = app_handle.clone();
                std::thread::spawn(move || {
                    shutdown_backend_inner(&handle);
                    handle.exit(0);
                });
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ready_handshake() {
        let line = r#"{"type":"ready","protocol":1,"host":"127.0.0.1","port":43827}"#;
        assert_eq!(parse_ready_line(line), Some(43827));
        assert_eq!(parse_ready_line("not json"), None);
        assert_eq!(parse_ready_line(r#"{"type":"ready","protocol":2,"port":1}"#), None);
        assert_eq!(parse_ready_line(r#"{"type":"other","protocol":1,"port":1}"#), None);
    }

    #[test]
    fn parses_http_status() {
        assert_eq!(parse_http_status("HTTP/1.1 200 OK\r\n\r\n{}"), Some(200));
        assert_eq!(parse_http_status("HTTP/1.1 401 Unauthorized\r\n"), Some(401));
        assert_eq!(parse_http_status("garbage"), None);
    }

    #[test]
    fn token_is_high_entropy_hex() {
        let a = random_token();
        let b = random_token();
        assert_eq!(a.len(), 64);
        assert_ne!(a, b);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
    }
}
