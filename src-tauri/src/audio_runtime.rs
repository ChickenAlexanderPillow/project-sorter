//! Only install the runtime pinned by this build. Workers always run from local slots.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};
use tauri::{Emitter, Manager};
pub const VERSION: &str = "5.0.0-trial.3";
const PIN: &str = include_str!("../audio-runtime.sha256");
type Result<T> = std::result::Result<T, String>;
pub fn base(app: &tauri::AppHandle) -> Result<PathBuf> {
    Ok(app.path().app_local_data_dir().map_err(err)?.join("Audio"))
}
fn err(e: impl ToString) -> String {
    e.to_string()
}
pub fn hash(p: &Path) -> Result<String> {
    let mut h = Sha256::new();
    std::io::copy(&mut fs::File::open(p).map_err(err)?, &mut h).map_err(err)?;
    Ok(format!("{:x}", h.finalize()))
}
// Use the UNC path so installation does not depend on a drive mapping or project.
const PACKAGE_SHARE: &str = r"\\NASPLUS\Vault\.pepper-packages\audio";

fn install_source() -> Result<PathBuf> {
    let shared = Path::new(PACKAGE_SHARE).join(PIN.trim());
    if shared.join("runtime.json").is_file() {
        return Ok(shared);
    }
    // Retain offline setup for complete portable trials.
    let local = staged()?;
    if local.join("runtime.json").is_file() {
        return Ok(local);
    }
    Err("Audio package unavailable. Connect to NASPLUS\\Vault and try again.".into())
}

fn staged() -> Result<PathBuf> {
    Ok(std::env::current_exe()
        .map_err(err)?
        .parent()
        .ok_or("Application folder unavailable")?
        .join("PepperAudio"))
}
fn manifest(root: &Path) -> Result<std::collections::BTreeMap<String, String>> {
    let bytes = fs::read(root.join("runtime.json")).map_err(|_| {
        "Cannot read the audio package. Check access or repair audio in Settings → Integrations."
    })?;
    if format!("{:x}", Sha256::digest(&bytes)) != PIN.trim() {
        return Err("Audio package does not match this Pepper build.".into());
    }
    let m: Value = serde_json::from_slice(&bytes).map_err(err)?;
    if m["protocol"] != 2 || m["version"] != VERSION {
        return Err("Incompatible audio protocol or version.".into());
    }
    serde_json::from_value(m["files"].clone()).map_err(err)
}
pub fn verify(app: &tauri::AppHandle, root: &Path, install: bool) -> Result<bool> {
    let files = manifest(root)?;
    let mut weights = true;
    for entry in walkdir::WalkDir::new(root) {
        let e = entry.map_err(err)?;
        if e.file_type().is_dir() {
            continue;
        }
        let name = e
            .path()
            .strip_prefix(root)
            .map_err(err)?
            .to_string_lossy()
            .replace('\\', "/");
        if !e.file_type().is_file() || name != "runtime.json" && !files.contains_key(&name) {
            return Err(format!("Unexpected runtime file {name}. Repair audio."));
        }
    }
    for (i, (name, digest)) in files.iter().enumerate() {
        if i % 40 == 0 {
            let _ = app.emit(
                "audio",
                json!({"event":"setup","percent":(if install {50}else{0})+50*i/files.len()}),
            );
        }
        if hash(&root.join(name)).as_ref() != Ok(digest) {
            if !install && name.starts_with("artifact/") && !root.join(name).exists() {
                weights = false;
                continue;
            }
            return Err(format!(
                "Audio integrity check failed for {name}. Repair audio in Settings → Integrations."
            ));
        }
    }
    Ok(weights)
}
fn config(dir: &Path) -> Result<Value> {
    match fs::read(dir.join("component.json")) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(err),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(json!({})),
        Err(e) => Err(err(e)),
    }
}
fn slot(dir: &Path, id: &Value) -> Result<PathBuf> {
    let uuid = uuid::Uuid::parse_str(id.as_str().unwrap_or(""))
        .map_err(|_| "Set up Pepper audio first.")?;
    Ok(dir.join(uuid.to_string()))
}
pub fn active(app: &tauri::AppHandle) -> Result<PathBuf> {
    let dir = base(app)?;
    let cfg = config(&dir)?;
    if cfg["disabled"] == true {
        return Err("Enable audio in Settings.".into());
    }
    slot(&dir, &cfg["active"])
}
pub fn manage(app: &tauri::AppHandle, action: &str) -> Result<Value> {
    let dir = base(app)?;
    let mut cfg = config(&dir)?;
    match action {
        "info" => {}
        "install" => {
            let source = install_source()?;
            let files = manifest(&source)?;
            fs::create_dir_all(&dir).map_err(err)?;
            let id = json!(uuid::Uuid::new_v4().to_string());
            let target = slot(&dir, &id)?;
            let tmp = tempfile::tempdir_in(&dir).map_err(err)?;
            for (i, name) in files
                .keys()
                .chain(std::iter::once(&"runtime.json".to_string()))
                .enumerate()
            {
                let file = tmp.path().join(name);
                fs::create_dir_all(file.parent().unwrap()).map_err(err)?;
                fs::copy(source.join(name), file).map_err(|e| {
                    format!("Cannot install {name}. Check the connection and free disk space. {e}")
                })?;
                if i % 40 == 0 {
                    let _ = app.emit("audio", json!({"event":"setup","percent":50*i/files.len()}));
                }
            }
            verify(app, tmp.path(), true)?;
            fs::rename(tmp.path(), target).map_err(err)?;
            cfg = json!({"active":id,"previous":cfg["active"]});
        }
        "disable" => cfg["disabled"] = json!(true),
        "enable" | "rollback" => {
            if action == "rollback" {
                cfg = json!({"active":cfg["previous"],"previous":cfg["active"]})
            }
            verify(app, &slot(&dir, &cfg["active"])?, true)?;
            cfg["disabled"] = json!(false);
        }
        _ => return Err("Unknown audio component action".into()),
    }
    if action != "info" {
        let mut tmp = tempfile::NamedTempFile::new_in(&dir).map_err(err)?;
        tmp.write_all(cfg.to_string().as_bytes()).map_err(err)?;
        tmp.as_file().sync_all().map_err(err)?;
        tmp.persist(dir.join("component.json")).map_err(err)?;
    }
    let compatible = |id: &Value| slot(&dir, id).and_then(|p| manifest(&p)).is_ok();
    Ok(
        json!({"installed":compatible(&cfg["active"]),"disabled":cfg["disabled"]==true,"rollback":compatible(&cfg["previous"]),"version":VERSION,"history":dir.join("queue").is_dir()}),
    )
}
pub fn ffmpeg(app: &tauri::AppHandle) -> Result<PathBuf> {
    let root = active(app)?;
    let name = "vendor/ffmpeg_bin/ffmpeg.exe";
    if manifest(&root)?.get(name) != Some(&hash(&root.join(name))?) {
        return Err("Repair Pepper audio to audition MOV streams.".into());
    }
    Ok(root.join(name))
}
