//! Only install the runtime pinned by this build. Workers always run from local slots.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};
use tauri::{Emitter, Manager};
pub const VERSION: &str = "5.1.0";
fn pin() -> &'static str {
    #[cfg(all(windows, target_arch = "x86_64"))]
    {
        include_str!("../audio-runtime-windows-x64.sha256")
    }
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        include_str!("../audio-runtime-macos-arm64.sha256")
    }
    #[cfg(all(target_os = "macos", not(target_arch = "aarch64")))]
    {
        include_str!("../audio-runtime-macos-x64.sha256")
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        include_str!("../audio-runtime-windows-x64.sha256")
    }
}
fn platform_id() -> &'static str {
    if cfg!(windows) {
        "windows-x64"
    } else if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        "macos-arm64"
    } else if cfg!(target_os = "macos") {
        "macos-x64"
    } else {
        "linux-x64"
    }
}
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
// The Huddle preset uses the UNC path on Windows so installation does not depend
// on a drive mapping. macOS probes the mounted package shares. PEPPER_AUDIO_PACKAGE_SHARE
// replaces that folder for another site.
fn package_share() -> PathBuf {
    #[cfg(windows)]
    {
        crate::site_defaults::audio_package_share()
    }
    #[cfg(not(windows))]
    {
        if let Some(share) = crate::site_defaults::audio_package_share_override() {
            return share;
        }
        crate::site_defaults::MAC_HUDDLE_AUDIO_PACKAGE_SHARES
            .iter()
            .map(PathBuf::from)
            .find(|path| path.is_dir())
            .unwrap_or_else(crate::site_defaults::audio_package_share)
    }
}

fn runtime_complete(path: &Path) -> bool {
    path.join("runtime.json").is_file() && path.join("denoiser.onnx").is_file()
}

fn bundled_runtime_candidates() -> Vec<PathBuf> {
    let leaf = format!("resources/audio-runtime/{}", platform_id());
    let stripped = format!("audio-runtime/{}", platform_id());
    let mut candidates = Vec::new();
    // Local Mac checkouts keep the fetched package in src-tauri, including release
    // binaries launched from that tree. Camera-sync already searches this path.
    candidates.push(Path::new(env!("CARGO_MANIFEST_DIR")).join(&leaf));
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(&leaf));
            candidates.push(dir.join("..").join("Resources").join(&leaf));
            candidates.push(dir.join("..").join("Resources").join(&stripped));
        }
    }
    candidates
}

fn bundled_runtime() -> Option<PathBuf> {
    bundled_runtime_candidates()
        .into_iter()
        .find(|path| runtime_complete(path))
}

fn install_source() -> Result<PathBuf> {
    if let Some(bundled) = bundled_runtime() {
        return Ok(bundled);
    }
    let share = package_share();
    let shared = share.join(pin().trim());
    if shared.join("runtime.json").is_file() {
        return Ok(shared);
    }
    // Retain offline setup for complete portable trials.
    let local = staged()?;
    if local.join("runtime.json").is_file() {
        return Ok(local);
    }
    if cfg!(debug_assertions) {
        return Err(
            "Bundled audio runtime is missing. Run python3 scripts/fetch-audio-runtime.py before packaging."
                .into(),
        );
    }
    if share.is_dir() {
        return Err(missing_package_message(&share));
    }
    Err(unavailable_package_message(&share))
}

fn missing_package_message(share: &Path) -> String {
    if crate::site_defaults::is_huddle_audio_package_share(share) {
        format!(
            "Audio package {VERSION} is missing from the NAS. Retry after it has been published."
        )
    } else {
        format!(
            "Audio package {VERSION} is missing from {}. Retry after it has been published.",
            share.display()
        )
    }
}

fn unavailable_package_message(share: &Path) -> String {
    if share == Path::new(crate::site_defaults::HUDDLE_AUDIO_PACKAGE_SHARE) {
        "Audio package unavailable. Connect to NASPLUS\\Vault and try again.".into()
    } else if crate::site_defaults::is_huddle_audio_package_share(share) {
        "Audio package unavailable. Mount the NAS share and try again.".into()
    } else {
        format!(
            "Audio package unavailable. Connect to {} and try again.",
            share.display()
        )
    }
}

fn staged() -> Result<PathBuf> {
    Ok(std::env::current_exe()
        .map_err(err)?
        .parent()
        .ok_or("Application folder unavailable")?
        .join("PepperAudio"))
}
fn manifest(root: &Path) -> Result<std::collections::BTreeMap<String, String>> {
    read_manifest(root).map(|(_, files)| files)
}

fn read_manifest(root: &Path) -> Result<(Vec<u8>, std::collections::BTreeMap<String, String>)> {
    let bytes = fs::read(root.join("runtime.json")).map_err(|_| {
        "Cannot read the audio package. Check access or repair audio in Settings → Integrations."
    })?;
    if format!("{:x}", Sha256::digest(&bytes)) != pin().trim() {
        return Err("Audio package does not match this Pepper build.".into());
    }
    let m: Value = serde_json::from_slice(&bytes).map_err(err)?;
    if m["protocol"] != 2 || m["version"] != VERSION {
        return Err("Incompatible audio protocol or version.".into());
    }
    Ok((
        bytes,
        serde_json::from_value(m["files"].clone()).map_err(err)?,
    ))
}
pub fn verify(app: &tauri::AppHandle, root: &Path, install: bool) -> Result<bool> {
    if root.join("runtime.json").is_file() {
        return verify_files(root, install, |n| progress(app, n));
    }
    #[cfg(not(windows))]
    {
        let _ = install;
        // Sync can still run from the resource worker before cleanup is installed.
        return macos_worker_script().map(|_| false);
    }
    #[cfg(windows)]
    {
        let _ = app;
        verify_files(root, install, |n| progress(app, n))
    }
}

fn verify_files(root: &Path, install: bool, mut report: impl FnMut(usize)) -> Result<bool> {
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
        if name.split('/').any(|part| part == "__pycache__") || name.ends_with(".pyc") {
            continue;
        }
        // File symlinks are part of the Mac Python layout. WalkDir reports them as
        // non-files unless they are followed; hash() already reads the target bytes.
        let regular = e.file_type().is_file() || (e.path().is_symlink() && e.path().is_file());
        if !regular || name != "runtime.json" && !files.contains_key(&name) {
            return Err(format!("Unexpected runtime file {name}. Repair audio."));
        }
    }
    for (i, (name, digest)) in files.iter().enumerate() {
        if i % 40 == 0 {
            report((if install { 50 } else { 0 }) + 50 * i / files.len());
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
// Tauri dev uses the installed app's identifier. Read the installed settings
// until the first dev change, but never switch the release's active worker.
const COMPONENT: &str = if cfg!(debug_assertions) {
    "component.dev.json"
} else {
    "component.json"
};
fn config(dir: &Path) -> Result<Value> {
    let selection = fs::read(dir.join(COMPONENT)).or_else(|e| {
        if cfg!(debug_assertions) && e.kind() == std::io::ErrorKind::NotFound {
            fs::read(dir.join("component.json"))
        } else {
            Err(e)
        }
    });
    match selection {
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
    fs::create_dir_all(dir.join("queue")).map_err(err)?;
    let cfg = config(&dir)?;
    if cfg["disabled"] == true {
        return Err("Enable audio in Settings.".into());
    }
    if let Ok(root) = slot(&dir, &cfg["active"]) {
        if root.join("runtime.json").is_file() {
            return Ok(root);
        }
    }
    #[cfg(not(windows))]
    {
        return macos_worker_root();
    }
    #[cfg(windows)]
    {
        slot(&dir, &cfg["active"])
    }
}
// A pin change means an update only for a PC that already opted in.
fn update_needed(dir: &Path, cfg: &Value) -> bool {
    slot(dir, &cfg["active"]).is_ok_and(|root| manifest(&root).is_err())
}

fn progress(app: &tauri::AppHandle, percent: usize) {
    let _ = app.emit("audio", json!({"event":"setup","percent":percent}));
}

#[derive(Default)]
struct Transfer {
    reused: usize,
    fetched: usize,
    bytes: u64,
}

// The target manifest is the only authority. Never take file names or
// expected hashes from an older (or damaged) local package.
fn populate(
    source: &Path,
    local: Option<&Path>,
    target: &Path,
    files: &std::collections::BTreeMap<String, String>,
    mut report: impl FnMut(usize),
) -> Result<Transfer> {
    let mut transfer = Transfer::default();
    for (i, (name, digest)) in files.iter().enumerate() {
        let file = target.join(name);
        fs::create_dir_all(file.parent().unwrap()).map_err(err)?;
        // Independent copies keep a later repair or corruption in one slot
        // from changing the previous version. No network stat on a hit.
        let cached = local.map(|root| root.join(name));
        if let Some(path) = cached.filter(|p| hash(p).as_ref() == Ok(digest)) {
            fs::copy(path, &file)
                .map_err(|e| format!("Cannot stage {name} locally. Check free disk space. {e}"))?;
            transfer.reused += 1;
        } else {
            transfer.bytes += fs::copy(source.join(name), &file).map_err(|e| {
                format!("Cannot install {name}. Check the connection and free disk space. {e}")
            })?;
            transfer.fetched += 1;
        }
        if i % 40 == 0 {
            report(50 * i / files.len());
        }
    }

    Ok(transfer)
}

fn install(
    dir: &Path,
    cfg: &Value,
    source: &Path,
    mut report: impl FnMut(usize),
) -> Result<(Value, Transfer)> {
    let (bytes, files) = read_manifest(source)?;
    fs::create_dir_all(dir).map_err(err)?;
    let local = slot(dir, &cfg["active"]).ok();
    let tmp = tempfile::tempdir_in(dir).map_err(err)?;
    let transfer = populate(source, local.as_deref(), tmp.path(), &files, &mut report)?;
    fs::write(tmp.path().join("runtime.json"), bytes).map_err(err)?;
    verify_files(tmp.path(), true, &mut report)?;
    let id = json!(uuid::Uuid::new_v4().to_string());
    fs::rename(tmp.path(), slot(dir, &id)?).map_err(err)?;
    Ok((
        json!({"active":id,"previous":cfg["active"],"disabled":cfg["disabled"]==true}),
        transfer,
    ))
}

fn save(dir: &Path, cfg: &Value) -> Result<()> {
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(err)?;
    tmp.write_all(cfg.to_string().as_bytes()).map_err(err)?;
    tmp.as_file().sync_all().map_err(err)?;
    tmp.persist(dir.join(COMPONENT)).map_err(err)?;
    Ok(())
}

pub fn manage(app: &tauri::AppHandle, action: &str) -> Result<Value> {
    manage_at(&base(app)?, action, install_source, |n| progress(app, n))
}

#[cfg(not(windows))]
fn macos_worker_root() -> Result<PathBuf> {
    let script = macos_worker_script()?;
    Ok(script.parent().unwrap_or(Path::new(".")).to_path_buf())
}

fn manage_at(
    dir: &Path,
    action: &str,
    source: impl FnOnce() -> Result<PathBuf>,
    mut report: impl FnMut(usize),
) -> Result<Value> {
    let mut cfg = config(dir)?;
    let mut transfer = None;
    let needs_update = update_needed(dir, &cfg);
    let enabled = cfg["disabled"] != true;
    let mut changed = true;
    match action {
        "info" => changed = false,
        "update" if !needs_update || !enabled => changed = false,
        "install" | "update" | "enable" if action != "enable" || needs_update => {
            // If Pepper itself was rolled back, restore the matching verified
            // slot offline. Never run a worker pinned to a different build.
            let previous = slot(dir, &cfg["previous"]).ok();
            if needs_update && previous.is_some_and(|p| verify_files(&p, true, &mut report).is_ok())
            {
                cfg =
                    json!({"active":cfg["previous"],"previous":cfg["active"],"disabled":!enabled});
            } else {
                let (next, stats) = install(dir, &cfg, &source()?, &mut report)?;
                cfg = next;
                transfer = Some(
                    json!({"reused":stats.reused,"fetched":stats.fetched,"bytes":stats.bytes}),
                );
            }
            if action == "enable" {
                cfg["disabled"] = json!(false);
            }
        }
        "disable" => cfg["disabled"] = json!(true),
        "enable" | "rollback" => {
            if action == "rollback" {
                cfg = json!({"active":cfg["previous"],"previous":cfg["active"]})
            }
            verify_files(&slot(dir, &cfg["active"])?, true, &mut report)?;
            cfg["disabled"] = json!(false);
        }
        _ => return Err("Unknown audio component action".into()),
    }
    if changed {
        save(dir, &cfg)?;
        report(100);
    }
    let compatible = |id: &Value| slot(dir, id).and_then(|p| manifest(&p)).is_ok();
    let installed = compatible(&cfg["active"]);
    Ok(json!({
        "installed":installed, "updateAvailable":!installed && slot(dir,&cfg["active"]).is_ok(),
        "disabled":cfg["disabled"]==true,"rollback":compatible(&cfg["previous"]),
        "version":VERSION,"history":dir.join("queue").is_dir(),"transfer":transfer
    }))
}
pub fn ffmpeg(app: &tauri::AppHandle) -> Result<PathBuf> {
    #[cfg(windows)]
    {
        let root = active(app)?;
        let name = "vendor/ffmpeg_bin/ffmpeg.exe";
        if manifest(&root)?.get(name) != Some(&hash(&root.join(name))?) {
            return Err("Repair Pepper audio to audition MOV streams.".into());
        }
        return Ok(root.join(name));
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        crate::media_tools::bundled_ffmpeg()
    }
}

fn bundled_python(root: &Path) -> Option<PathBuf> {
    let windows = root.join("python").join("python.exe");
    if windows.is_file() {
        return Some(windows);
    }
    let unix = root.join("python").join("bin").join("python3");
    unix.is_file().then_some(unix)
}

fn host_python() -> Result<&'static str> {
    ["python3", "python"]
        .into_iter()
        .find(|name| {
            std::process::Command::new(name)
                .arg("--version")
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status()
                .map(|status| status.success())
                .unwrap_or(false)
        })
        .ok_or_else(|| "Python 3 is required to run the audio worker.".into())
}

pub fn worker_command(root: &Path) -> Result<std::process::Command> {
    let packaged = root.join("pepper_audio_worker.py");
    if packaged.is_file() {
        let python = if let Some(path) = bundled_python(root) {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                if let Ok(meta) = fs::metadata(&path) {
                    let mut perm = meta.permissions();
                    perm.set_mode(perm.mode() | 0o755);
                    let _ = fs::set_permissions(&path, perm);
                }
            }
            path.to_string_lossy().into_owned()
        } else {
            host_python()?.to_string()
        };
        let mut cmd = std::process::Command::new(python);
        cmd.arg(&packaged);
        cmd.env("PEPPER_AUDIO_RUNTIME", root);
        cmd.env("PEPPER_DENOISER_MODEL", root.join("denoiser.onnx"));
        cmd.env("PYTHONDONTWRITEBYTECODE", "1");
        cmd.env(
            "PYTHONPATH",
            root.join("site-packages").to_string_lossy().as_ref(),
        );
        if let Ok(ffmpeg) = crate::media_tools::bundled_ffmpeg() {
            cmd.env("PEPPER_FFMPEG", ffmpeg);
        } else if root.join("vendor/ffmpeg_bin/ffmpeg.exe").is_file() {
            cmd.env("PEPPER_FFMPEG", root.join("vendor/ffmpeg_bin/ffmpeg.exe"));
        }
        return Ok(cmd);
    }
    let legacy = root.join(if cfg!(windows) {
        "PepperAudio.exe"
    } else {
        "PepperAudio"
    });
    if legacy.is_file() {
        return Ok(std::process::Command::new(legacy));
    }
    #[cfg(not(windows))]
    {
        let script = macos_worker_script()?;
        let mut cmd = std::process::Command::new(host_python()?);
        cmd.arg(script);
        if let Ok(ffmpeg) = crate::media_tools::bundled_ffmpeg() {
            cmd.env("PEPPER_FFMPEG", ffmpeg);
        }
        return Ok(cmd);
    }
    #[cfg(windows)]
    {
        Err("The audio worker is missing. Repair audio in Settings → Integrations.".into())
    }
}

pub fn denoiser_ready(root: &Path) -> bool {
    root.join("denoiser.onnx").is_file()
        || bundled_runtime().is_some_and(|path| path.join("denoiser.onnx").is_file())
}

pub fn cleanup_available(app: &tauri::AppHandle) -> bool {
    active(app)
        .ok()
        .is_some_and(|root| denoiser_ready(&root))
        || bundled_runtime().is_some_and(|path| path.join("denoiser.onnx").is_file())
}

#[cfg(not(windows))]
fn macos_worker_script() -> Result<PathBuf> {
    let debug = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/audio/pepper_audio_macos.py");
    if debug.is_file() {
        return Ok(debug);
    }
    let exe_dir = std::env::current_exe()
        .map_err(err)?
        .parent()
        .ok_or("Application folder unavailable")?
        .to_path_buf();
    for candidate in [
        exe_dir.join("resources/audio/pepper_audio_macos.py"),
        exe_dir.join("../Resources/resources/audio/pepper_audio_macos.py"),
        exe_dir.join("../Resources/audio/pepper_audio_macos.py"),
    ] {
        if candidate.is_file() {
            return Ok(candidate);
        }
    }
    Err("The macOS audio worker is missing from this Pepper build.".into())
}

#[cfg(test)]
#[path = "audio_runtime_tests.rs"]
mod tests;
