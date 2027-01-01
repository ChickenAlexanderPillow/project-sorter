//! Local approval-copy generation for platforms without the Windows Render Pool.
//! Windows keeps RenderPool. Frame.io upload stays a separate, optional step.
#![cfg_attr(windows, allow(dead_code))]

use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Mutex, OnceLock},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const REVIEW_FPS: u32 = 25;
const APPROVAL_SUFFIX: &str = "_APPROVAL_1080p_WM_TC.mp4";
const SOURCE_SETTLE: Duration = Duration::from_secs(2);

#[cfg(windows)]
pub fn kick_project(_root: PathBuf) {}

#[cfg(windows)]
pub fn kick_client(_client_path: PathBuf) {}

#[cfg(not(windows))]
pub fn kick_project(root: PathBuf) {
    enqueue(Job::Project(root));
}

#[cfg(not(windows))]
pub fn kick_client(client_path: PathBuf) {
    enqueue(Job::Client(client_path));
}

#[cfg(not(windows))]
enum Job {
    Project(PathBuf),
    Client(PathBuf),
}

#[cfg(not(windows))]
fn enqueue(job: Job) {
    let state = worker_state();
    let mut pending = state.pending.lock().unwrap_or_else(|error| error.into_inner());
    pending.push(job);
    if state.running.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    drop(pending);
    thread::spawn(|| loop {
        let jobs = {
            let mut pending = state.pending.lock().unwrap_or_else(|error| error.into_inner());
            if pending.is_empty() {
                state.running.store(false, std::sync::atomic::Ordering::SeqCst);
                return;
            }
            pending.drain(..).collect::<Vec<_>>()
        };
        let mut clients = HashSet::new();
        for job in jobs {
            match job {
                Job::Project(root) => clients.extend(client_dirs(&root)),
                Job::Client(path) => {
                    clients.insert(path);
                }
            }
        }
        for client in clients {
            if let Err(error) = process_client(&client) {
                eprintln!("Local approval copy failed for {}: {error}", client.display());
            }
        }
    });
}

#[cfg(not(windows))]
struct WorkerState {
    pending: Mutex<Vec<Job>>,
    running: std::sync::atomic::AtomicBool,
}

#[cfg(not(windows))]
fn worker_state() -> &'static WorkerState {
    static STATE: OnceLock<WorkerState> = OnceLock::new();
    STATE.get_or_init(|| WorkerState {
        pending: Mutex::new(Vec::new()),
        running: std::sync::atomic::AtomicBool::new(false),
    })
}

fn client_dirs(root: &Path) -> Vec<PathBuf> {
    let mut clients = Vec::new();
    let Ok(entries) = fs::read_dir(root) else {
        return clients;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            continue;
        }
        let Some(name) = path.file_name().and_then(|value| value.to_str()) else {
            continue;
        };
        if name == ".pepper" || name == "_logs" || name == "_INGEST" || name.starts_with("XX") {
            continue;
        }
        if name.to_ascii_uppercase().starts_with("SEASON ") {
            if let Ok(season_entries) = fs::read_dir(&path) {
                for season_entry in season_entries.flatten() {
                    let season_path = season_entry.path();
                    if season_entry.file_type().is_ok_and(|kind| kind.is_dir())
                        && season_path.join("03_EXPORTS").is_dir()
                    {
                        clients.push(season_path);
                    }
                }
            }
            continue;
        }
        if path.join("03_EXPORTS").is_dir() {
            clients.push(path);
        }
    }
    clients
}

pub fn process_client(client_path: &Path) -> Result<(), String> {
    let exports = client_path.join("03_EXPORTS");
    if !exports.is_dir() {
        return Ok(());
    }
    if let Some(source) = refresh_source(&exports)? {
        render_source(client_path, &source, true)?;
        let _ = fs::remove_file(exports.join(".pepper-approval-refresh.json"));
        return Ok(());
    }
    let Some(stem) = crate::waiting_source(&exports) else {
        return Ok(());
    };
    let source = source_for_stem(&exports, &stem)?;
    if !source_is_settled(&source) {
        return Ok(());
    }
    render_source(client_path, &source, false)
}

fn refresh_source(exports: &Path) -> Result<Option<PathBuf>, String> {
    let marker = exports.join(".pepper-approval-refresh.json");
    if !marker.is_file() {
        return Ok(None);
    }
    let value: serde_json::Value = serde_json::from_slice(&fs::read(&marker).map_err(|error| error.to_string())?)
        .map_err(|error| error.to_string())?;
    let source = value
        .get("source")
        .and_then(|value| value.as_str())
        .ok_or("Approval refresh is missing its source")?;
    let path = exports.join(source);
    if !path.is_file() {
        return Err("The original clean export is unavailable".into());
    }
    Ok(Some(path))
}

fn source_for_stem(exports: &Path, stem: &str) -> Result<PathBuf, String> {
    let pending = exports.join("APPROVAL/PENDING").join(format!("{stem}.mp4"));
    if pending.is_file() {
        return Ok(pending);
    }
    let direct = exports.join(format!("{stem}.mp4"));
    if direct.is_file() {
        return Ok(direct);
    }
    Err(format!("Clean export {stem}.mp4 is unavailable"))
}

fn source_is_settled(path: &Path) -> bool {
    fs::metadata(path)
        .and_then(|metadata| metadata.modified())
        .ok()
        .and_then(|modified| SystemTime::now().duration_since(modified).ok())
        .is_some_and(|age| age >= SOURCE_SETTLE)
}

fn render_source(client_path: &Path, source: &Path, force: bool) -> Result<(), String> {
    let exports = client_path.join("03_EXPORTS");
    let approval_dir = exports.join("APPROVAL");
    fs::create_dir_all(&approval_dir).map_err(|error| error.to_string())?;
    let stem = source
        .file_stem()
        .and_then(|value| value.to_str())
        .ok_or("Clean export name is unavailable")?;
    let output_name = format!("{stem}{APPROVAL_SUFFIX}");
    let output_path = approval_dir.join(&output_name);
    let manifest_path = approval_dir.join("JSON").join(format!("{output_name}.review.json"));
    if !force && output_path.is_file() && manifest_path.is_file() {
        return Ok(());
    }
    if force && output_path.is_file() {
        supersede_existing(&approval_dir, &output_name)?;
    }
    write_progress(&approval_dir, &output_name, "Rendering approval copy", 1)?;
    let result = render_copy(client_path, source, &output_path, &manifest_path, &output_name);
    let _ = fs::remove_file(progress_path(&approval_dir, &output_name));
    result
}

fn supersede_existing(approval_dir: &Path, output_name: &str) -> Result<(), String> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or_default();
    let archive = approval_dir.join("SUPERSEDED").join(format!("IDENTITY-{stamp}"));
    fs::create_dir_all(&archive).map_err(|error| error.to_string())?;
    let current = approval_dir.join(output_name);
    if current.is_file() {
        fs::rename(&current, archive.join(output_name)).map_err(|error| error.to_string())?;
    }
    let manifest = approval_dir.join("JSON").join(format!("{output_name}.review.json"));
    if manifest.is_file() {
        let archive_json = approval_dir.join("JSON").join("SUPERSEDED").join(format!("IDENTITY-{stamp}"));
        fs::create_dir_all(&archive_json).map_err(|error| error.to_string())?;
        fs::rename(&manifest, archive_json.join(format!("{output_name}.review.json")))
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn render_copy(
    client_path: &Path,
    source: &Path,
    output_path: &Path,
    manifest_path: &Path,
    output_name: &str,
) -> Result<(), String> {
    let ffmpeg = crate::media_tools::bundled_ffmpeg()?;
    let ffprobe = ffprobe_path()?;
    let duration = probe_duration(&ffprobe, source)?;
    let (font, timecode_font) = fonts()?;
    let staging = output_path
        .parent()
        .ok_or("Approval folder is unavailable")?
        .join(".staging");
    fs::create_dir_all(&staging).map_err(|error| error.to_string())?;
    fs::create_dir_all(manifest_path.parent().ok_or("Approval JSON folder is unavailable")?)
        .map_err(|error| error.to_string())?;
    fs::create_dir_all(
        manifest_path
            .parent()
            .ok_or("Approval JSON folder is unavailable")?
            .join(".staging"),
    )
    .map_err(|error| error.to_string())?;
    let temporary = staging.join(format!("{output_name}.part-{}.mp4", std::process::id()));
    let label_path = staging.join(format!("client-label-{}.txt", std::process::id()));
    let client = client_label(client_path);
    fs::write(&label_path, &client).map_err(|error| error.to_string())?;
    let version = version_label(source);
    let approval_title = if version.is_empty() {
        "FOR APPROVAL ONLY".to_string()
    } else {
        format!("FOR APPROVAL ONLY  |  {version}")
    };
    let date = display_date();
    let filter = format!(
        "[0:v]scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,fps={REVIEW_FPS},format=yuv420p,drawbox=x=iw*0.03:y=ih*0.80+55:w=iw*0.94:h=ih*0.08:color=black@0.68:t=fill,drawbox=x=iw*0.03:y=ih*0.80+55:w=iw*0.94:h=ih*0.08:color=white@0.22:t=1,drawtext=fontfile='{}':textfile='{}':expansion=none:x=w*0.05:y=h*0.80+73:fontsize=22:fontcolor=white@0.98,drawtext=fontfile='{}':timecode='00\\:00\\:00\\:00':r={REVIEW_FPS}:x=w*0.05:y=h*0.80+110:fontsize=21:fontcolor=white@0.88,drawtext=fontfile='{}':text='{approval_title}':x=w*0.95-tw:y=h*0.80+73:fontsize=23:fontcolor=white@0.98,drawtext=fontfile='{}':text='{date}':x=w*0.95-tw:y=h*0.80+110:fontsize=18:fontcolor=white@0.84,format=yuv420p[video]",
        escape_filter_path(&font),
        escape_filter_path(&label_path),
        escape_filter_path(&timecode_font),
        escape_filter_path(&font),
        escape_filter_path(&font),
    );
    let mut child = Command::new(&ffmpeg)
        .args([
            "-hide_banner",
            "-nostats",
            "-progress",
            "pipe:1",
            "-y",
            "-xerror",
            "-i",
        ])
        .arg(source)
        .args([
            "-filter_complex",
            &filter,
            "-map",
            "[video]",
            "-map",
            "0:a?",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "22",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "160k",
            "-movflags",
            "+faststart",
        ])
        .arg(&temporary)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Unable to start FFmpeg: {error}"))?;
    let stderr = child.stderr.take();
    let stderr_handle = thread::spawn(move || {
        let mut detail = String::new();
        if let Some(stderr) = stderr {
            let _ = std::io::Read::read_to_string(&mut BufReader::new(stderr), &mut detail);
        }
        detail
    });
    if let Some(stdout) = child.stdout.take() {
        let approval_dir = output_path.parent().unwrap_or(Path::new("."));
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Some(progress) = progress_percent(&line, duration) {
                let _ = write_progress(approval_dir, output_name, "Rendering approval copy", progress);
            }
        }
    }
    let status = child
        .wait()
        .map_err(|error| format!("FFmpeg did not finish: {error}"))?;
    let detail = stderr_handle.join().unwrap_or_default();
    let _ = fs::remove_file(&label_path);
    if !status.success() {
        let _ = fs::remove_file(&temporary);
        return Err(format!("Approval render failed: {}", detail.trim()));
    }
    if !temporary.is_file() || fs::metadata(&temporary).map(|metadata| metadata.len()).unwrap_or(0) == 0 {
        return Err("Approval render produced an empty file".into());
    }
    if output_path.exists() {
        fs::remove_file(output_path).map_err(|error| error.to_string())?;
    }
    fs::rename(&temporary, output_path).map_err(|error| error.to_string())?;
    write_manifest(source, output_path, manifest_path, &client)?;
    Ok(())
}

fn progress_percent(line: &str, duration: f64) -> Option<u32> {
    let micros = line.strip_prefix("out_time_ms=")?.parse::<f64>().ok()?;
    if duration <= 0.0 {
        return None;
    }
    Some(((micros / 1_000_000.0) / duration * 100.0).clamp(1.0, 99.0) as u32)
}

fn write_progress(approval_dir: &Path, output_name: &str, phase: &str, progress: u32) -> Result<(), String> {
    let path = progress_path(approval_dir, output_name);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let mut file = fs::File::create(&path).map_err(|error| error.to_string())?;
    file.write_all(
        serde_json::json!({ "phase": phase, "progress": progress })
            .to_string()
            .as_bytes(),
    )
    .map_err(|error| error.to_string())
}

fn progress_path(approval_dir: &Path, output_name: &str) -> PathBuf {
    approval_dir
        .join("JSON/.staging")
        .join(format!("{output_name}.progress.json"))
}

fn write_manifest(source: &Path, output_path: &Path, manifest_path: &Path, client: &str) -> Result<(), String> {
    let output_sha256 = sha256_file(output_path)?;
    let payload = serde_json::json!({
        "schema": "approval-review-v1",
        "source": source.file_name().and_then(|value| value.to_str()).unwrap_or_default(),
        "client": client,
        "watermark_profile": "bottom-footer-v1:FOR REVIEW ONLY",
        "timecode": true,
        "render_profile": "1080p-review-v3",
        "frame_rate": REVIEW_FPS,
        "output_sha256": output_sha256,
    });
    let integrity = format!("{:x}", Sha256::digest(payload.to_string().as_bytes()));
    let mut manifest = payload;
    manifest["integrity_sha256"] = serde_json::Value::String(integrity);
    if let Some(parent) = manifest_path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    fs::write(manifest_path, serde_json::to_vec_pretty(&manifest).map_err(|error| error.to_string())?)
        .map_err(|error| error.to_string())
}

fn sha256_file(path: &Path) -> Result<String, String> {
    let bytes = fs::read(path).map_err(|error| error.to_string())?;
    Ok(format!("{:x}", Sha256::digest(bytes)))
}

fn client_label(client_path: &Path) -> String {
    let metadata = fs::read(client_path.join(".pepper-client.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok());
    if let Some(companies) = metadata
        .as_ref()
        .and_then(|value| value.get("identity"))
        .and_then(|value| value.get("companies"))
        .and_then(|value| value.as_array())
    {
        let mut seen = HashSet::new();
        let names: Vec<String> = companies
            .iter()
            .filter_map(|company| company.get("name")?.as_str())
            .map(str::trim)
            .filter(|name| !name.is_empty() && seen.insert(name.to_lowercase()))
            .map(str::to_string)
            .collect();
        if !names.is_empty() {
            return names.join(" & ");
        }
    }
    client_path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("CLIENT")
        .to_string()
}

fn version_label(source: &Path) -> String {
    let stem = source.file_stem().and_then(|value| value.to_str()).unwrap_or_default();
    crate::versioned_stem(stem)
        .ok()
        .and_then(|(_, version)| version)
        .map(|version| format!("V{version}"))
        .unwrap_or_default()
}

fn display_date() -> String {
    chrono::Local::now().format("%d-%m-%Y").to_string()
}

fn fonts() -> Result<(PathBuf, PathBuf), String> {
    let candidates = if cfg!(target_os = "macos") {
        vec![
            (
                PathBuf::from("/System/Library/Fonts/Supplemental/Arial.ttf"),
                PathBuf::from("/System/Library/Fonts/Supplemental/Courier New.ttf"),
            ),
            (
                PathBuf::from("/Library/Fonts/Arial.ttf"),
                PathBuf::from("/System/Library/Fonts/Supplemental/Courier New.ttf"),
            ),
            (
                PathBuf::from("/System/Library/Fonts/Supplemental/Arial.ttf"),
                PathBuf::from("/System/Library/Fonts/Supplemental/Andale Mono.ttf"),
            ),
            (
                PathBuf::from("/Library/Fonts/Arial Unicode.ttf"),
                PathBuf::from("/System/Library/Fonts/Supplemental/Courier New.ttf"),
            ),
        ]
    } else {
        vec![(
            PathBuf::from("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
            PathBuf::from("/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"),
        )]
    };
    candidates
        .into_iter()
        .find(|(font, timecode)| font.is_file() && timecode.is_file())
        .ok_or_else(|| "Approval fonts are unavailable on this computer".into())
}

fn ffprobe_path() -> Result<PathBuf, String> {
    crate::media_tools::bundled_ffprobe().or_else(|_| {
        which("ffprobe").ok_or_else(|| "FFprobe is unavailable on this platform".into())
    })
}

fn which(name: &str) -> Option<PathBuf> {
    std::env::var_os("PATH").and_then(|paths| {
        std::env::split_paths(&paths)
            .map(|dir| dir.join(name))
            .find(|path| path.is_file())
    })
}

fn probe_duration(ffprobe: &Path, source: &Path) -> Result<f64, String> {
    let output = Command::new(ffprobe)
        .args(["-v", "error", "-show_entries", "format=duration", "-of", "json"])
        .arg(source)
        .output()
        .map_err(|error| format!("Unable to start FFprobe: {error}"))?;
    if !output.status.success() {
        return Err("Clean export is not a readable video yet".into());
    }
    let value: serde_json::Value =
        serde_json::from_slice(&output.stdout).map_err(|error| error.to_string())?;
    value
        .get("format")
        .and_then(|format| format.get("duration"))
        .and_then(|duration| duration.as_str())
        .and_then(|duration| duration.parse::<f64>().ok())
        .filter(|duration| *duration > 0.0)
        .ok_or_else(|| "Clean export duration is unavailable".into())
}

fn escape_filter_path(path: &Path) -> String {
    path.to_string_lossy()
        .replace('\\', "/")
        .replace(':', "\\:")
        .replace('\'', "\\'")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_dir(label: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "pepper_local_approval_{label}_{}_{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn output_name_matches_the_windows_review_copy() {
        assert_eq!(
            format!("Show_V2{APPROVAL_SUFFIX}"),
            "Show_V2_APPROVAL_1080p_WM_TC.mp4"
        );
    }

    #[test]
    fn company_label_matches_the_approval_watcher() {
        let root = test_dir("label");
        fs::write(
            root.join(".pepper-client.json"),
            r#"{"identity":{"companies":[{"id":"1","name":"Acme"},{"id":"2","name":"acme"},{"id":"3","name":"Beta"}]}}"#,
        )
        .unwrap();
        assert_eq!(client_label(&root), "Acme & Beta");
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(not(windows))]
    #[test]
    fn local_renderer_writes_a_watermarked_copy_and_manifest() {
        if crate::media_tools::bundled_ffmpeg().is_err() {
            return;
        }
        let ffmpeg = crate::media_tools::bundled_ffmpeg().expect("ffmpeg");
        let root = test_dir("render");
        let exports = root.join("03_EXPORTS");
        fs::create_dir_all(&exports).unwrap();
        fs::write(
            root.join(".pepper-client.json"),
            r#"{"identity":{"companies":[{"id":"1","name":"Northwind"}]}}"#,
        )
        .unwrap();
        let source = exports.join("Northwind_V1.mp4");
        let status = Command::new(&ffmpeg)
            .args([
                "-hide_banner",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "testsrc=size=640x360:rate=25",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=1000:sample_rate=48000",
                "-t",
                "1",
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
            ])
            .arg(&source)
            .status()
            .expect("source render");
        assert!(status.success());
        // waiting_source ignores files created before the Render Pool cutoff; a
        // freshly written export is eligible. Bypass the settle window in tests.
        let output = exports.join("APPROVAL/Northwind_V1_APPROVAL_1080p_WM_TC.mp4");
        render_source(&root, &source, false).expect("local approval render");
        assert!(output.is_file());
        let probe = Command::new(ffprobe_path().unwrap())
            .args(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0"])
            .arg(&output)
            .output()
            .unwrap();
        assert_eq!(String::from_utf8_lossy(&probe.stdout).trim(), "1920,1080");
        let manifest = exports.join("APPROVAL/JSON/Northwind_V1_APPROVAL_1080p_WM_TC.mp4.review.json");
        let value: serde_json::Value = serde_json::from_slice(&fs::read(manifest).unwrap()).unwrap();
        assert_eq!(value["client"], "Northwind");
        assert_eq!(value["render_profile"], "1080p-review-v3");
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(not(windows))]
    #[test]
    fn process_client_renders_a_settled_waiting_export() {
        if crate::media_tools::bundled_ffmpeg().is_err() {
            return;
        }
        let ffmpeg = crate::media_tools::bundled_ffmpeg().expect("ffmpeg");
        let root = test_dir("waiting");
        let exports = root.join("03_EXPORTS");
        fs::create_dir_all(&exports).unwrap();
        let source = exports.join("Northwind_V1.mp4");
        let status = Command::new(&ffmpeg)
            .args([
                "-hide_banner", "-y", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=25",
                "-f", "lavfi", "-i", "sine=frequency=1000:sample_rate=48000", "-t", "1",
                "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
            ])
            .arg(&source)
            .status()
            .expect("source render");
        assert!(status.success());
        thread::sleep(SOURCE_SETTLE + Duration::from_millis(200));
        process_client(&root).expect("waiting export render");
        assert!(exports.join("APPROVAL/Northwind_V1_APPROVAL_1080p_WM_TC.mp4").is_file());
        fs::remove_dir_all(root).unwrap();
    }
}
