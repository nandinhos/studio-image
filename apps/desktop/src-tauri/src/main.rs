#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use base64::Engine;
use serde::Serialize;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use tauri::{Manager, RunEvent};
use tauri_plugin_dialog::DialogExt;

const KEYRING_SERVICE: &str = "dev.nando.imagestudio";
const ALLOWED_SECRET_KEY: &str = "gemini_api_key";
const MAX_PICK_IMAGE_BYTES: usize = 25 * 1024 * 1024;
const MAX_EXPORT_FILE_BYTES: usize = 35 * 1024 * 1024;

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

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PickedImagePayload {
    file_name: String,
    data_base64: String,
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

fn validate_secret_key(key: &str) -> Result<&str, String> {
    if key == ALLOWED_SECRET_KEY {
        Ok(ALLOWED_SECRET_KEY)
    } else {
        Err("Unsupported secret key.".to_string())
    }
}

fn validate_secret_value(value: &str) -> Result<String, String> {
    let trimmed = value.trim();
    if trimmed.len() < 10 || trimmed.len() > 512 {
        return Err("Secret value must be between 10 and 512 characters.".to_string());
    }
    if trimmed.chars().any(char::is_control) {
        return Err("Secret value contains invalid control characters.".to_string());
    }
    Ok(trimmed.to_string())
}

fn decode_bounded_base64(raw: &str, max_bytes: usize) -> Result<Vec<u8>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Base64 payload cannot be empty.".to_string());
    }

    let payload = if trimmed.starts_with("data:") {
        match trimmed.find(";base64,") {
            Some(idx) => &trimmed[idx + ";base64,".len()..],
            None => return Err("Invalid data URL base64 prefix.".to_string()),
        }
    } else {
        trimmed
    };

    if payload.is_empty() {
        return Err("Base64 payload cannot be empty.".to_string());
    }

    let estimated_max = (payload.len() / 4).saturating_mul(3);
    if estimated_max > max_bytes.saturating_add(3) {
        return Err(format!(
            "Base64 payload exceeds maximum allowed size of {max_bytes} bytes."
        ));
    }

    let decoded = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .map_err(|_| "Invalid base64 payload.".to_string())?;

    if decoded.len() > max_bytes {
        return Err(format!(
            "Decoded payload exceeds maximum allowed size of {max_bytes} bytes."
        ));
    }

    Ok(decoded)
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

#[tauri::command]
fn secret_set(key: String, value: String) -> Result<(), String> {
    let safe_key = validate_secret_key(&key)?;
    let safe_value = validate_secret_value(&value)?;
    let entry = keyring::Entry::new(KEYRING_SERVICE, safe_key)
        .map_err(|_| "Unable to access system keyring.".to_string())?;
    entry
        .set_password(&safe_value)
        .map_err(|_| "Unable to store secret in system keyring.".to_string())
}

#[tauri::command]
fn secret_delete(key: String) -> Result<(), String> {
    let safe_key = validate_secret_key(&key)?;
    let entry = keyring::Entry::new(KEYRING_SERVICE, safe_key)
        .map_err(|_| "Unable to access system keyring.".to_string())?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("Unable to delete secret from system keyring.".to_string()),
    }
}

#[tauri::command]
fn secret_has(key: String) -> Result<bool, String> {
    let safe_key = validate_secret_key(&key)?;
    let entry = keyring::Entry::new(KEYRING_SERVICE, safe_key)
        .map_err(|_| "Unable to access system keyring.".to_string())?;
    match entry.get_password() {
        Ok(secret) => Ok(!secret.trim().is_empty()),
        Err(keyring::Error::NoEntry) => Ok(false),
        Err(_) => Err("Unable to read secret status from system keyring.".to_string()),
    }
}

#[tauri::command]
async fn pick_image_file(app: tauri::AppHandle) -> Result<Option<PickedImagePayload>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let selected = app
            .dialog()
            .file()
            .add_filter("Images", &["png", "jpg", "jpeg", "webp"])
            .blocking_pick_file();

        let Some(file_path) = selected else {
            return Ok(None);
        };

        let path = file_path
            .into_path()
            .map_err(|_| "Selected file path is not accessible on local filesystem.".to_string())?;

        let metadata = std::fs::metadata(&path)
            .map_err(|_| "Unable to inspect selected image file.".to_string())?;
        if metadata.len() as usize > MAX_PICK_IMAGE_BYTES {
            return Err("Selected image exceeds maximum allowed size of 25 MiB.".to_string());
        }

        let bytes = std::fs::read(&path)
            .map_err(|_| "Unable to read selected image file.".to_string())?;
        if bytes.len() > MAX_PICK_IMAGE_BYTES {
            return Err("Selected image exceeds maximum allowed size of 25 MiB.".to_string());
        }

        let file_name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("image")
            .to_string();

        let data_base64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
        Ok(Some(PickedImagePayload {
            file_name,
            data_base64,
        }))
    })
    .await
    .map_err(|_| "Failed to complete image picker task.".to_string())?
}

#[tauri::command]
async fn save_exported_file(
    app: tauri::AppHandle,
    default_name: String,
    data_base64: String,
) -> Result<Option<String>, String> {
    let bytes = decode_bounded_base64(&data_base64, MAX_EXPORT_FILE_BYTES)?;
    let sanitized_default = default_name.trim().to_string();

    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app.dialog().file();
        if !sanitized_default.is_empty() {
            dialog = dialog.set_file_name(&sanitized_default);
        }

        let Some(file_path) = dialog.blocking_save_file() else {
            return Ok(None);
        };

        let dest_path = file_path
            .into_path()
            .map_err(|_| "Selected export path is not accessible on local filesystem.".to_string())?;

        let parent = dest_path
            .parent()
            .ok_or_else(|| "Selected export path has no parent directory.".to_string())?;
        let base_name = dest_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("export");
        static EXPORT_TMP_COUNTER: std::sync::atomic::AtomicU64 =
            std::sync::atomic::AtomicU64::new(0);
        let seq = EXPORT_TMP_COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let tmp_path = parent.join(format!(".{base_name}.tmp-{}-{seq}", std::process::id()));

        std::fs::write(&tmp_path, &bytes)
            .map_err(|_| "Unable to write exported file.".to_string())?;

        if std::fs::rename(&tmp_path, &dest_path).is_err() {
            let _ = std::fs::remove_file(&tmp_path);
            return Err("Unable to finalize exported file.".to_string());
        }

        Ok(Some(dest_path.to_string_lossy().to_string()))
    })
    .await
    .map_err(|_| "Failed to complete export save task.".to_string())?
}

fn main() {
    let state = Arc::new(Mutex::new(SidecarState::default()));
    let managed = ManagedSidecar {
        child: Mutex::new(None),
        state: Arc::clone(&state),
    };

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(managed)
        .invoke_handler(tauri::generate_handler![
            get_sidecar_status,
            get_desktop_info,
            open_external_url,
            secret_set,
            secret_delete,
            secret_has,
            pick_image_file,
            save_exported_file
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

            if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, ALLOWED_SECRET_KEY) {
                if let Ok(secret) = entry.get_password() {
                    if let Ok(clean_secret) = validate_secret_value(&secret) {
                        cmd.env("NANDO_GEMINI_API_KEY", clean_secret);
                    }
                }
            }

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

    #[test]
    fn enforces_strict_secret_key_whitelist() {
        assert_eq!(validate_secret_key("gemini_api_key"), Ok("gemini_api_key"));
        assert!(validate_secret_key("openai_api_key").is_err());
        assert!(validate_secret_key("codex_api_key").is_err());
        assert!(validate_secret_key("").is_err());
        assert!(validate_secret_key(" gemini_api_key ").is_err());
    }

    #[test]
    fn validates_secret_value_bounds_and_control_chars() {
        assert_eq!(
            validate_secret_value("  AIzaSyA1234567890  "),
            Ok("AIzaSyA1234567890".to_string())
        );
        assert!(validate_secret_value("").is_err());
        assert!(validate_secret_value("   ").is_err());
        assert!(validate_secret_value("short9999").is_err());
        assert!(validate_secret_value(&"a".repeat(513)).is_err());
        assert!(validate_secret_value("valid_prefix\ninjection").is_err());
        assert!(validate_secret_value("valid_prefix\0null").is_err());
    }

    #[test]
    fn decodes_bounded_base64_and_rejects_oversized_or_invalid() {
        let raw = base64::engine::general_purpose::STANDARD.encode(b"hello-world");
        assert_eq!(decode_bounded_base64(&raw, 64), Ok(b"hello-world".to_vec()));

        let data_url = format!("data:image/png;base64,{raw}");
        assert_eq!(
            decode_bounded_base64(&data_url, 64),
            Ok(b"hello-world".to_vec())
        );

        assert!(decode_bounded_base64(&raw, 5).is_err());
        assert!(decode_bounded_base64("!!!not-base64!!!", 64).is_err());
        assert!(decode_bounded_base64("data:image/png,missing-base64-marker", 64).is_err());
        assert!(decode_bounded_base64("", 64).is_err());
    }
}
