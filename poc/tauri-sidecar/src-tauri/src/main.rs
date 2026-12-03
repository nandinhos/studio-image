#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::{Arc, Mutex};
use serde::Serialize;
use tauri::{Manager, RunEvent};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

#[derive(Default, Clone, Serialize)]
struct SidecarState {
    pid: Option<u32>,
    port: Option<u16>,
    sharp_version: Option<String>,
    ready: bool,
    last_error: Option<String>,
}

struct ManagedSidecar {
    child: Mutex<Option<CommandChild>>,
    state: Arc<Mutex<SidecarState>>,
}

#[tauri::command]
fn get_sidecar_status(managed: tauri::State<'_, ManagedSidecar>) -> SidecarState {
    managed.state.lock().unwrap().clone()
}

#[tauri::command]
fn report_ipc_test(app_handle: tauri::AppHandle, payload: serde_json::Value) {
    println!("TAURI_IPC_ROUNDTRIP_OK {}", payload);
    if std::env::var("STUDIO_POC_AUTO_EXIT").ok().as_deref() == Some("1") {
        app_handle.exit(0);
    }
}

fn main() {
    let state = Arc::new(Mutex::new(SidecarState::default()));
    let managed = ManagedSidecar {
        child: Mutex::new(None),
        state: Arc::clone(&state),
    };

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .manage(managed)
        .invoke_handler(tauri::generate_handler![get_sidecar_status, report_ipc_test])
        .setup(|app| {
            let sidecar_cmd = app
                .shell()
                .sidecar("studio-sidecar")
                .map_err(|e| format!("Failed to resolve sidecar: {e}"))?;

            let (mut rx, child) = sidecar_cmd
                .spawn()
                .map_err(|e| format!("Failed to spawn sidecar: {e}"))?;

            let pid = child.pid();
            let managed_state = app.state::<ManagedSidecar>();
            let state_ref = Arc::clone(&managed_state.state);
            {
                let mut guard = state_ref.lock().unwrap();
                guard.pid = Some(pid);
            }
            {
                let mut child_guard = managed_state.child.lock().unwrap();
                *child_guard = Some(child);
            }

            let app_handle = app.handle().clone();
            let auto_exit = std::env::var("STUDIO_POC_AUTO_EXIT").ok().as_deref() == Some("1");

            tauri::async_runtime::spawn(async move {
                while let Some(event) = rx.recv().await {
                    match event {
                        CommandEvent::Stdout(line) => {
                            let text = String::from_utf8_lossy(&line).trim().to_string();
                            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) {
                                if v.get("event").and_then(|e| e.as_str()) == Some("sidecar.ready") {
                                    let mut guard = state_ref.lock().unwrap();
                                    guard.ready = true;
                                    guard.port = v.get("port").and_then(|p| p.as_u64()).map(|p| p as u16);
                                    guard.sharp_version = v.get("sharpVersion").and_then(|s| s.as_str()).map(str::to_string);
                                    println!("TAURI_SIDECAR_READY {}", text);
                                    if auto_exit {
                                        let h = app_handle.clone();
                                        std::thread::spawn(move || {
                                            std::thread::sleep(std::time::Duration::from_secs(4));
                                            h.exit(0);
                                        });
                                    }
                                }
                            }
                        }
                        CommandEvent::Stderr(err) => {
                            let text = String::from_utf8_lossy(&err).trim().to_string();
                            if !text.is_empty() {
                                let mut guard = state_ref.lock().unwrap();
                                guard.last_error = Some(text);
                            }
                        }
                        CommandEvent::Terminated(payload) => {
                            println!("TAURI_SIDECAR_TERMINATED {:?}", payload.code);
                            break;
                        }
                        _ => {}
                    }
                }
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(managed) = app_handle.try_state::<ManagedSidecar>() {
                if let Some(child) = managed.child.lock().unwrap().take() {
                    let _ = child.kill();
                    println!("TAURI_SIDECAR_KILLED_ON_EXIT");
                }
            }
        }
    });
}
