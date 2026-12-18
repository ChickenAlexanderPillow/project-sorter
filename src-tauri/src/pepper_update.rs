// Keep the app alive until the signed installer has reached its preinstall hook.
use tauri::{ipc::Channel, Manager, ResourceId, Webview};
use tauri_plugin_updater::Update;

struct VerifiedInstaller(Vec<u8>);
impl tauri::Resource for VerifiedInstaller {}

#[tauri::command]
pub async fn download_pepper_update(
    webview: Webview,
    rid: ResourceId,
    progress: Channel<serde_json::Value>,
) -> Result<ResourceId, String> {
    let update = webview
        .resources_table()
        .get::<Update>(rid)
        .map_err(|e| e.to_string())?;
    let mut first = true;
    let bytes = update
        .download(
            |size, total| {
                if first {
                    first = false;
                    let _ = progress.send(
                        serde_json::json!({"event":"Started","data":{"contentLength":total}}),
                    );
                }
                let _ = progress
                    .send(serde_json::json!({"event":"Progress","data":{"chunkLength":size}}));
            },
            || {
                let _ = progress.send(serde_json::json!({"event":"Finished"}));
            },
        )
        .await
        .map_err(|e| e.to_string())?;
    // Update::download returns only after verifying the embedded updater key.
    if !bytes.starts_with(b"MZ") {
        return Err("Expected a Windows installer".into());
    }
    Ok(webview.resources_table().add(VerifiedInstaller(bytes)))
}

#[tauri::command]
pub async fn install_pepper_update(webview: Webview, rid: ResourceId) -> Result<(), String> {
    let installer = webview
        .resources_table()
        .take::<VerifiedInstaller>(rid)
        .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || launch(&installer.0))
        .await
        .map_err(|e| e.to_string())??;
    // A normal Tauri exit runs the worker shutdown handler, unlike process::exit.
    webview.app_handle().exit(0);
    Ok(())
}

fn launch(bytes: &[u8]) -> Result<(), String> {
    use std::{
        fs,
        process::Command,
        thread,
        time::{Duration, Instant},
    };

    let dir = tempfile::Builder::new()
        .prefix("Pepper-update-")
        .tempdir()
        .map_err(|e| e.to_string())?;
    let path = dir.path().join("Pepper-setup.exe");
    let pending = dir.path().join("Pepper.pending");
    let ready = dir.path().join("Pepper.ready");
    let nonce = uuid::Uuid::new_v4();
    fs::write(&path, bytes).map_err(|e| e.to_string())?;
    fs::write(&pending, nonce.as_bytes()).map_err(|e| e.to_string())?;
    let mut installer = Command::new(&path)
        .args(["/S", "/UPDATE", "/HANDOFF"])
        .current_dir(dir.path())
        .spawn()
        .map_err(|e| e.to_string())?;
    // Require evidence in our own filesystem view. A process starting or
    // signalling a kernel event alone does not prove it can update this install.
    let deadline = Instant::now() + Duration::from_secs(60);
    loop {
        if let Some(status) = installer.try_wait().map_err(|e| e.to_string())? {
            return Err(format!("Installer stopped before installation: {status}"));
        }
        if fs::read(&ready).is_ok_and(|value| value == nonce.as_bytes()) {
            let _ = dir.keep();
            return Ok(());
        }
        if Instant::now() >= deadline {
            return Err("Installer did not signal readiness".into());
        }
        thread::sleep(Duration::from_millis(100));
    }
}
