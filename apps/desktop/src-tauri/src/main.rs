#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use serde::Serialize;
use tauri::{Manager, RunEvent};

#[derive(Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SidecarState {
    ready: bool,
    base_url: Option<String>,
    port: Option<u16>,
    token: Option<String>,
    workspace_dir: Option<String>,
    version: Option<String>,
    last_error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopInfo {
    platform: String,
    arch: String,
    app_version: String,
}

struct ManagedSidecar {
    child: Mutex<Option<Child>>,
    state: Arc<Mutex<SidecarState>>,
}

#[derive(Debug, PartialEq)]
struct ParsedReadyPayload {
    base_url: String,
    port: u16,
    token: String,
    workspace_dir: String,
    version: String,
}

fn parse_sidecar_ready_line(line: &str) -> Option<ParsedReadyPayload> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return None;
    }
    let val: serde_json::Value = serde_json::from_str(trimmed).ok()?;
    if val.get("event")?.as_str()? != "sidecar.ready" {
        return None;
    }

    let base_url = val.get("baseUrl")?.as_str()?.to_string();
    let port = u16::try_from(val.get("port")?.as_u64()?).ok()?;
    let token = val.get("token")?.as_str()?.to_string();
    let workspace_dir = val.get("workspaceDir")?.as_str()?.to_string();
    let version = val
        .get("version")
        .and_then(|v| v.as_str())
        .unwrap_or("1.0.0")
        .to_string();

    if !base_url.starts_with("http://127.0.0.1:") || token.len() < 24 {
        return None;
    }

    Some(ParsedReadyPayload {
        base_url,
        port,
        token,
        workspace_dir,
        version,
    })
}

fn is_non_fatal_sidecar_stderr_line(line: &str) -> bool {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return true;
    }
    trimmed.contains("ExperimentalWarning:")
        || trimmed.contains("DeprecationWarning:")
        || trimmed.contains("MaxListenersExceededWarning:")
        || trimmed.contains("node --trace-warnings")
}

fn validate_external_https_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if !trimmed.starts_with("https://") {
        return Err("Only https:// external URLs are permitted.".to_string());
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("URL contains invalid whitespace or control characters.".to_string());
    }
    Ok(trimmed.to_string())
}

fn resolve_sidecar_binary_and_entry(app: &tauri::App) -> Result<(PathBuf, PathBuf), String> {
    let node_filename = if cfg!(windows) { "node.exe" } else { "node" };

    if let Ok(resource_dir) = app.path().resource_dir() {
        let bundled_root = resource_dir.join("resources").join("sidecar");
        let bundled_node = bundled_root.join(node_filename);
        let bundled_cli = bundled_root.join("apps").join("server").join("dist").join("cli.js");
        if bundled_node.exists() && bundled_cli.exists() {
            return Ok((bundled_node, bundled_cli));
        }
    }

    if let Ok(explicit_entry) = std::env::var("NANDO_SIDECAR_ENTRY") {
        let entry = PathBuf::from(explicit_entry);
        if entry.exists() {
            return Ok((PathBuf::from(node_filename), entry));
        }
    }

    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let dev_cli = manifest_dir
        .join("..")
        .join("..")
        .join("server")
        .join("dist")
        .join("cli.js");
    if dev_cli.exists() {
        return Ok((PathBuf::from(node_filename), dev_cli));
    }

    Err("Unable to locate sidecar runtime or apps/server/dist/cli.js.".to_string())
}

#[tauri::command]
fn get_sidecar_status(managed: tauri::State<'_, ManagedSidecar>) -> SidecarState {
    managed.state.lock().unwrap().clone()
}

#[tauri::command]
fn get_desktop_info() -> DesktopInfo {
    DesktopInfo {
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
    }
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let safe_url = validate_external_https_url(&url)?;
    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = Command::new("explorer");
        c.arg(&safe_url);
        c
    };
    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut c = Command::new("open");
        c.arg(&safe_url);
        c
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut cmd = {
        let mut c = Command::new("xdg-open");
        c.arg(&safe_url);
        c
    };

    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Failed to open browser: {e}"))?;

    Ok(())
}

fn main() {
    let state = Arc::new(Mutex::new(SidecarState::default()));
    let managed = ManagedSidecar {
        child: Mutex::new(None),
        state: Arc::clone(&state),
    };

    let app = tauri::Builder::default()
        .manage(managed)
        .invoke_handler(tauri::generate_handler![
            get_sidecar_status,
            get_desktop_info,
            open_external_url
        ])
        .setup(|app| {
            let workspace_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("nando-image-studio"))
                .join("workspace");

            let _ = std::fs::create_dir_all(&workspace_dir);

            let (node_bin, cli_entry) = match resolve_sidecar_binary_and_entry(app) {
                Ok(pair) => pair,
                Err(err) => {
                    let managed = app.state::<ManagedSidecar>();
                    let mut guard = managed.state.lock().unwrap();
                    guard.last_error = Some(err);
                    return Ok(());
                }
            };

            let mut cmd = Command::new(&node_bin);
            cmd.arg(&cli_entry)
                .arg("--sidecar")
                .arg("--no-open")
                .arg("--port")
                .arg("0")
                .arg("--workspace")
                .arg(&workspace_dir)
                .env_remove("OPENAI_API_KEY")
                .env_remove("CODEX_API_KEY")
                .env_remove("OPENAI_BASE_URL")
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());

            match cmd.spawn() {
                Ok(mut child) => {
                    let stdout = child.stdout.take();
                    let stderr = child.stderr.take();
                    let managed_state = app.state::<ManagedSidecar>();
                    let state_ref = Arc::clone(&managed_state.state);

                    {
                        let mut child_guard = managed_state.child.lock().unwrap();
                        *child_guard = Some(child);
                    }

                    if let Some(out) = stdout {
                        let out_state = Arc::clone(&state_ref);
                        std::thread::spawn(move || {
                            let reader = BufReader::new(out);
                            for line in reader.lines().map_while(Result::ok) {
                                if let Some(parsed) = parse_sidecar_ready_line(&line) {
                                    let mut guard = out_state.lock().unwrap();
                                    guard.ready = true;
                                    guard.base_url = Some(parsed.base_url);
                                    guard.port = Some(parsed.port);
                                    guard.token = Some(parsed.token);
                                    guard.workspace_dir = Some(parsed.workspace_dir);
                                    guard.version = Some(parsed.version);
                                    guard.last_error = None;
                                }
                            }
                        });
                    }

                    if let Some(err_stream) = stderr {
                        let err_state = Arc::clone(&state_ref);
                        std::thread::spawn(move || {
                            let reader = BufReader::new(err_stream);
                            for line in reader.lines().map_while(Result::ok) {
                                let trimmed = line.trim();
                                if !is_non_fatal_sidecar_stderr_line(trimmed) {
                                    let mut guard = err_state.lock().unwrap();
                                    guard.last_error = Some(trimmed.to_string());
                                }
                            }
                        });
                    }
                }
                Err(err) => {
                    let managed = app.state::<ManagedSidecar>();
                    let mut guard = managed.state.lock().unwrap();
                    guard.last_error = Some(format!("Failed to spawn sidecar: {err}"));
                }
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Nando Image Studio Tauri application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(managed) = app_handle.try_state::<ManagedSidecar>() {
                if let Some(mut child) = managed.child.lock().unwrap().take() {
                    let _ = child.kill();
                    let _ = child.wait();
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_external_https_urls_strictly() {
        assert_eq!(
            validate_external_https_url("https://chatgpt.com/auth"),
            Ok("https://chatgpt.com/auth".to_string())
        );
        assert!(validate_external_https_url("http://127.0.0.1:8080").is_err());
        assert!(validate_external_https_url("javascript:alert(1)").is_err());
        assert!(validate_external_https_url("https://example.com/a b").is_err());
    }

    #[test]
    fn parses_valid_sidecar_ready_payload_and_rejects_non_loopback_or_short_token() {
        let valid = r#"{"event":"sidecar.ready","baseUrl":"http://127.0.0.1:41234","port":41234,"token":"0123456789abcdef0123456789abcdef","workspaceDir":"/tmp/ws","version":"1.0.0"}"#;
        let parsed = parse_sidecar_ready_line(valid).expect("expected valid sidecar payload");
        assert_eq!(parsed.port, 41234);
        assert_eq!(parsed.base_url, "http://127.0.0.1:41234");

        let bad_host = r#"{"event":"sidecar.ready","baseUrl":"http://0.0.0.0:41234","port":41234,"token":"0123456789abcdef0123456789abcdef","workspaceDir":"/tmp/ws"}"#;
        assert!(parse_sidecar_ready_line(bad_host).is_none());

        let short_token = r#"{"event":"sidecar.ready","baseUrl":"http://127.0.0.1:41234","port":41234,"token":"short","workspaceDir":"/tmp/ws"}"#;
        assert!(parse_sidecar_ready_line(short_token).is_none());
    }

    #[test]
    fn filters_non_fatal_node_warnings_from_sidecar_stderr() {
        assert!(is_non_fatal_sidecar_stderr_line(
            "(node:1234) ExperimentalWarning: SQLite is an experimental feature and might change at any time"
        ));
        assert!(is_non_fatal_sidecar_stderr_line(
            "(Use `node --trace-warnings ...` to show where the warning was created)"
        ));
        assert!(is_non_fatal_sidecar_stderr_line("   "));
        assert!(!is_non_fatal_sidecar_stderr_line(
            "Error: Cannot find module '@nando/core'"
        ));
    }
}
