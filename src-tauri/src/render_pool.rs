#[cfg(all(windows, feature = "approval-resources"))]
mod managed {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Write},
        os::windows::process::CommandExt,
        process::{Child, Command, Stdio},
        sync::{Arc, Mutex},
        time::{Duration, Instant},
    };
    use tauri::Manager;

    struct Host {
        child: Child,
        root: String,
        latest: Arc<Mutex<Option<(Instant, serde_json::Value)>>>,
    }
    static HOST: Mutex<Option<Host>> = Mutex::new(None);

    pub fn drain() {
        if let Ok(mut slot) = HOST.lock() {
            if let Some(mut host) = slot.take() {
                host.child.stdin.take();
                let _ = host.child.wait();
            }
        }
    }

    pub fn poll(
        app: tauri::AppHandle,
        root: String,
        request: Option<serde_json::Value>,
    ) -> Result<serde_json::Value, ()> {
        use tauri_plugin_store::StoreExt;
        let config = app.get_store("config.json").ok_or(())?;
        if config
            .get("workspaceRoot")
            .as_ref()
            .and_then(|v| v.as_str())
            != Some(root.as_str())
        {
            return Err(());
        }
        let mut slot = HOST.lock().map_err(|_| ())?;
        if let Some(host) = slot.as_mut() {
            if host.child.try_wait().map_err(|_| ())?.is_some() {
                *slot = None;
            } else if host.root != root {
                host.child.stdin.take();
                return Err(());
            }
        }
        if slot.is_none() {
            if !std::path::Path::new(&root).is_absolute() || request.is_some() {
                return Err(());
            }
            let resources = app.path().resource_dir().map_err(|_| ())?.join("resources");
            let data = app.path().app_local_data_dir().map_err(|_| ())?;
            let id = check(&resources, &data)?;
            let dir = resources.join("approvals");
            let mut child = Command::new(dir.join("RenderPool.exe"))
                .arg("--managed")
                .arg(&root)
                .arg(data.join("approvals"))
                .arg(id)
                .current_dir(dir)
                .creation_flags(0x08000000)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|_| ())?;
            let output = child.stdout.take().ok_or(())?;
            let latest = Arc::new(Mutex::new(None));
            let status = latest.clone();
            std::thread::spawn(move || {
                for line in BufReader::new(output).lines().map_while(Result::ok) {
                    if let Ok(value) = serde_json::from_str(&line) {
                        if let Ok(mut last) = status.lock() {
                            *last = Some((Instant::now(), value));
                        }
                    }
                }
            });
            *slot = Some(Host {
                child,
                latest,
                root,
            });
        }
        let host = slot.as_mut().ok_or(())?;
        let last = host.latest.lock().map_err(|_| ())?;
        let (at, value) = last.as_ref().ok_or(())?;
        if at.elapsed() > Duration::from_secs(12) {
            return Err(());
        }
        if let Some(command) = request {
            if command.to_string().len() > 512 {
                return Err(());
            }
            writeln!(host.child.stdin.as_mut().ok_or(())?, "{}", command).map_err(|_| ())?;
        }
        Ok(value.clone())
    }
}

pub fn shutdown() {
    #[cfg(all(windows, feature = "approval-resources"))]
    managed::drain();
}

#[tauri::command]
pub async fn approval_pool(
    app: tauri::AppHandle,
    root: String,
    request: Option<serde_json::Value>,
) -> Result<serde_json::Value, ()> {
    #[cfg(all(windows, feature = "approval-resources"))]
    return tauri::async_runtime::spawn_blocking(move || managed::poll(app, root, request))
        .await
        .map_err(|_| ())?;
    #[cfg(not(all(windows, feature = "approval-resources")))]
    {
        let _ = (app, root, request);
        Err(())
    }
}

#[cfg(any(test, all(windows, feature = "approval-resources")))]
fn identity(data: &std::path::Path) -> Result<String, ()> {
    use std::fs;
    let file = data.join("approval-worker-id");
    if !file.try_exists().map_err(|_| ())? {
        fs::create_dir_all(data).map_err(|_| ())?;
        let id = uuid::Uuid::new_v4().simple().to_string();
        let temp = data.join(&id);
        fs::write(&temp, id).map_err(|_| ())?;
        // Publish a complete ID without replacing another simultaneous check.
        let published = fs::hard_link(&temp, &file);
        let _ = fs::remove_file(temp);
        if published.is_err() && !file.is_file() {
            return Err(());
        }
    }
    let id = fs::read_to_string(file).map_err(|_| ())?;
    if id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(());
    }
    Ok(id)
}

#[cfg(all(windows, feature = "approval-resources"))]
fn check(root: &std::path::Path, data: &std::path::Path) -> Result<String, ()> {
    use sha2::{Digest, Sha256};
    use std::fs;
    let manifest: serde_json::Value =
        serde_json::from_str(include_str!("../approval-manifest.json")).map_err(|_| ())?;
    let files = manifest["files"].as_object().ok_or(())?;
    if files.len() != 10 || !files.contains_key("thumbnail.mjs") || !files.contains_key("RenderPool.exe") || manifest["workspace"] != "" {
        return Err(());
    }
    let dir = root.join("approvals");
    let verify = |path: &std::path::Path, expected: &str| {
        let mut hash = Sha256::new();
        std::io::copy(&mut fs::File::open(path).map_err(|_| ())?, &mut hash).map_err(|_| ())?;
        if format!("{:x}", hash.finalize()) != expected {
            return Err(());
        }
        Ok(())
    };
    for (name, digest) in files {
        verify(&dir.join(name), digest.as_str().ok_or(())?)?;
    }
    verify(
        &root.join("media-tools/ffprobe.exe"),
        "05e8fa639450f8191635192871ae37a3ec3e4638fa12f3b7d49c6522ba16a8ed",
    )?;
    identity(data)
}

#[test]
fn identity_survives_rechecks_and_rejects_corruption() {
    let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    let id = identity(&dir).unwrap();
    assert_eq!(identity(&dir).unwrap(), id);
    std::fs::write(dir.join("approval-worker-id"), "broken").unwrap();
    assert!(identity(&dir).is_err());
    std::fs::remove_file(dir.join("approval-worker-id")).unwrap();
    std::fs::remove_dir(dir).unwrap();
}
