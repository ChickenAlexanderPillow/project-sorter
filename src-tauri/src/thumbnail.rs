use super::*;
use std::process::{Command, Stdio};

// Match thumbnail.mjs. Opening or preparing a draft also creates a revision,
// so only use the timestamp committed by an explicit save.
pub(super) fn draft_saved_ms(client: &Path, config_id: &serde_json::Value) -> Option<u64> {
    let project = client.parent()?;
    let name = client.file_name()?.to_str()?;
    let metadata = fs::read(client.join(".pepper-client.json")).ok()
        .and_then(|data| serde_json::from_slice::<serde_json::Value>(&data).ok()).unwrap_or_default();
    let id = metadata["id"].as_str().filter(|s| !s.is_empty()).unwrap_or(name);
    let key = serde_json::json!([config_id, project.file_name()?.to_str()?, id]);
    let hash = format!("{:x}", Sha256::digest(key.to_string().as_bytes()));
    let head = project.parent()?.join(".pepper/thumbnail-projects/v1/native").join(hash).join("head.json");
    let pointer: serde_json::Value = serde_json::from_slice(&fs::read(head).ok()?).ok()?;
    pointer["savedMs"].as_u64()
}

#[test]
fn production_activity_reads_the_native_draft_pointer() {
    let root = tempfile::tempdir().unwrap();
    let client = root.path().join("Project/Sample_HUDDLE");
    fs::create_dir_all(&client).unwrap();
    // SHA-256 of JSON.stringify(["fixture","Project","Sample_HUDDLE"]) in Node.
    let dir = root.path().join(".pepper/thumbnail-projects/v1/native")
        .join("8f43085b1b27fd436c3404b55a505d319ab49413ae94bf020966d4205c104dce");
    fs::create_dir_all(&dir).unwrap();
    let read = || draft_saved_ms(&client, &serde_json::json!("fixture"));
    fs::write(dir.join("head.json"), br#"{"rev":"initial"}"#).unwrap();
    assert_eq!(read(), None);
    fs::write(dir.join("head.json"), br#"{"rev":"edited","savedMs":1700000000123}"#).unwrap();
    assert_eq!(read(), Some(1700000000123));
}

pub(super) fn enabled(client: &Path) -> bool {
    let name = client
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_uppercase();
    ["_HUDDLE", "_EXHIBITOR", "_PRODUCT"]
        .iter()
        .any(|s| name.ends_with(s))
        && client
            .ancestors()
            .nth(2)
            .is_some_and(|root| root.join(".pepper/native-thumbnail.json").is_file())
}

pub(super) fn call(
    app: &tauri::AppHandle,
    client: &Path,
    request: serde_json::Value,
) -> Result<serde_json::Value, String> {
    if !enabled(client) {
        return Err("Native thumbnails are disabled".into());
    }
    run_tool(app, client, request, "thumbnail.mjs")
}

fn run_tool(
    app: &tauri::AppHandle,
    client: &Path,
    request: serde_json::Value,
    tool: &str,
) -> Result<serde_json::Value, String> {
    #[cfg(not(debug_assertions))]
    let root = app.path().resource_dir().map_err(|e| e.to_string())?;
    #[cfg(debug_assertions)]
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let script = root.join("resources/media-tools").join(tool);
    let approvals = script.parent().unwrap().join("../approvals");
    let mut cmd = if let Some(runtime) = crate::media_tools::bundled_node(&approvals) {
        Command::new(runtime)
    } else if cfg!(debug_assertions) || cfg!(target_os = "macos") {
        Command::new("node")
    } else {
        return Err("The packaged thumbnail runtime is missing".into());
    };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    if tool == "editorial.mjs" {
        cmd.arg("--use-system-ca");
        #[cfg(debug_assertions)]
        cmd.env("PEPPER_COPY_ENV", root.join("../.env.thumbnail-copy.local"));
        #[cfg(not(debug_assertions))]
        cmd.env_remove("PEPPER_COPY_ENV");
        cmd.env(
            "PEPPER_TRANSCRIPT_CACHE",
            app.path()
                .app_cache_dir()
                .map_err(|e| e.to_string())?
                .join("thumbnail-transcripts"),
        );
    }
    let mut child = cmd
        .arg(script)
        .arg(client)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    serde_json::to_writer(child.stdin.take().unwrap(), &request).map_err(|e| e.to_string())?;
    let output = child.wait_with_output().map_err(|e| e.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    serde_json::from_slice(&output.stdout).map_err(|e| e.to_string())
}

fn editorial(
    app: &tauri::AppHandle,
    client: &Path,
    mut q: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let shared = enabled(client);
    if !shared && !cfg!(debug_assertions) {
        return Err("Thumbnail drafts are disabled here.".into());
    }
    let mode = q["mode"].as_str().ok_or("Missing thumbnail type")?;
    if !matches!(mode, "HUDDLE" | "EXHIBITOR" | "PRODUCT") {
        return Err("Unsupported thumbnail type".into());
    }
    if q["action"] == "transcribe" {
        // Resolve the selected export again here. Never accept an upload path from the WebView.
        let file = if shared {
            let opened = call(
                app,
                client,
                serde_json::json!({"action":"open","session":q["session"],"advanced":q["advanced"]}),
            )?;
            if opened["mine"] != true
                || opened["d"]["id"] != q["id"]
                || opened["d"]["rev"] != q["rev"]
            {
                return Err("The draft changed. Reopen it before transcribing.".into());
            }
            PathBuf::from(opened["file"].as_str().ok_or("Missing clean export")?)
        } else {
            let exports = client.join("03_EXPORTS");
            let latest = scan_video_versions(&exports)?
                .into_iter()
                .max_by_key(|v| v.version)
                .ok_or("No clean export available")?;
            let pending = exports.join("APPROVAL/PENDING");
            let path = exports.join(&latest.relative_path);
            if path.parent() != Some(pending.as_path())
                || q["clean"]["filename"] != latest.filename
                || q["clean"]["added_at"] != latest.added_at
                || q["clean"]["version"] != latest.version
                || q["clean"]["size"].as_u64() != latest.size
            {
                return Err("Clean export changed. Refresh the client before transcribing.".into());
            }
            path
        };
        if !is_video_file(&file) || !file.is_file() {
            return Err("Clean export unavailable.".into());
        }
        q["media"] = serde_json::json!(file);
    }
    run_tool(app, client, q, "editorial.mjs")
}
#[tauri::command]
pub async fn thumbnail_editor(
    app: tauri::AppHandle,
    client_path: String,
    request: serde_json::Value,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let client = Path::new(&client_path);
        if request["action"] == "enabled" {
            return Ok(serde_json::json!(enabled(client)));
        }
        if request["action"] == "unpublish" {
            return Err("Use Advanced unpublish".into());
        }
        if matches!(request["action"].as_str(), Some("headlines" | "transcribe")) {
            return editorial(&app, client, request);
        }
        let result = call(&app, client, request)?;
        for file in ["file", "before"]
            .iter()
            .filter_map(|key| result[*key].as_str())
        {
            app.asset_protocol_scope()
                .allow_file(file)
                .map_err(|e| e.to_string())?;
        }
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}
