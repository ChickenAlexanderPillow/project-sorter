use libc::EXDEV;
use chrono::Datelike;
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};
pub mod thumbnail;
use walkdir::WalkDir;

mod audio_preview;
mod audio;
mod audio_runtime;
mod audio_paths;
mod video_numbers;
mod frameio;
mod restream;
mod studio_mail;
mod ingest;
mod media_browser;
mod media_playback;
mod client_files;
mod edit_project;
mod camera_sync;
mod media_drop;
mod sort_transfer;
mod premiere_health;
mod file_drag;
mod file_locations;
mod takehome;
mod workspace;
mod existing_client;
mod premiere_templates;
mod background;
mod render_pool;
mod local_approval;
#[cfg(windows)]
mod pepper_update;
mod computer_names;
mod nas_storage;
mod media_tools;
#[cfg(target_os = "macos")]
mod macos_menu;
mod site_defaults;

#[derive(Debug, Serialize, Deserialize, Clone)]
struct ClientInfo {
    #[serde(default)]
    video_number: Option<u32>,
    #[serde(default)]
    identity: Option<ClientIdentity>,
    #[serde(default)]
    name: String,
    path: String,
    #[serde(default)]
    client_type: Option<String>,
    #[serde(default)]
    huddle_template: Option<String>,
    #[serde(default)]
    sponsored: bool,
    #[serde(default)]
    pinned: bool,
    season: Option<String>,
    status: String,
    missing: Vec<String>,
    export_status: ExportStatus,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct IdentityCompany { id: String, name: String }
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
struct IdentityPerson { id: String, name: String, #[serde(default)] title: String, company_id: String }
#[derive(Debug, Serialize, Deserialize, Clone)]
struct ClientIdentity { companies: Vec<IdentityCompany>, #[serde(default)] people: Vec<IdentityPerson> }
impl ClientIdentity {
    fn validate(&self) -> Result<(), String> {
        let mut ids = HashSet::new(); let mut names = HashSet::new();
        if self.companies.is_empty() { return Err("Add at least one company".into()); }
        for company in &self.companies {
            if company.id.trim().is_empty() || company.name.trim().is_empty() || company.name.chars().any(char::is_control)
                || !ids.insert(company.id.clone()) || !names.insert(company.name.trim().to_lowercase()) {
                return Err("Company names and IDs must be nonempty and unique".into());
            }
        }
        if self.people.len() > 4 { return Err("Add up to four people".into()); }
        let mut people = HashSet::new();
        for person in &self.people {
            if person.id.trim().is_empty() || person.name.trim().is_empty() || !ids.contains(&person.company_id) || !people.insert(&person.id)
                || person.name.chars().chain(person.title.chars()).any(char::is_control) {
                return Err("Each person needs a unique ID, name and valid company".into());
            }
        }
        Ok(())
    }
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
struct ExportStatus {
    #[serde(default)]
    edit_ms: Option<u64>,
    #[serde(default)]
    project_added_ms: Option<u64>,
    #[serde(default)]
    draft_ms: Option<u64>,
    #[serde(default)]
    details_ms: Option<u64>,
    #[serde(default)]
    import_ms: Option<u64>,
    #[serde(default)]
    publish_attempt_ms: Option<u64>,
    versions: Vec<ExportVersion>,
    approval_versions: Vec<ExportVersion>,
    latest_version: Option<u32>,
    latest_filename: Option<String>,
    approval_company: Option<String>,
    approval_ready: bool,
    approval_in_progress: bool,
    approval_progress_phase: Option<String>,
    approval_progress_version: Option<u32>,
    final_version: Option<u32>,
    final_filename: Option<String>,
    #[serde(default)]
    final_published_at: Option<String>,
    final_current: bool,
    #[serde(default)]
    publish_failed: bool,
    issue: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct ExportVersion {
    #[serde(default)]
    size: Option<u64>,
    version: u32,
    filename: String,
    relative_path: String,
    added_at: String,
    frameio: Option<FrameIoRecord>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct FrameIoRecord {
    schema_version: u32,
    state: String,
    source_size: u64,
    source_modified_nanos: u128,
    destination_account_id: String,
    destination_project_id: String,
    destination_folder_id: String,
    file_id: Option<String>,
    share_id: Option<String>,
    share_url: Option<String>,
    updated_at: String,
    last_error: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
struct ProjectRootOption {
    name: String,
    path: String,
    number: u32,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct AddableWorkspaceProject {
    name: String,
    path: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct AddedWorkspaceProject {
    project: ProjectRootOption,
    config: Option<workspace::WorkspaceConfig>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct RemovedWorkspaceProject {
    config: Option<workspace::WorkspaceConfig>,
}

fn project_root_option(path: &Path, name: &str) -> ProjectRootOption {
    let number = name
        .split_once('_')
        .and_then(|(prefix, _)| prefix.parse::<u32>().ok())
        .unwrap_or(0);
    ProjectRootOption {
        name: name.to_string(),
        path: path.to_string_lossy().to_string(),
        number,
    }
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
struct ProjectShow {
    name: String,
}

#[derive(Debug, Serialize)]
struct ProjectShowCatalog {
    path: String,
    shows: Vec<ProjectShow>,
}

#[derive(Debug, Serialize, Clone)]
struct ClientExportStatusUpdate {
    name: String,
    export_status: ExportStatus,
}

#[derive(Debug, Serialize, Clone)]
struct ApprovalProgressStatus {
    client_name: String,
    phase: Option<String>,
    pending_version: Option<u32>,
}

#[derive(Debug, Serialize, Clone)]
struct ClientScanProgress {
    project_root: String,
    scan_id: u64,
    phase: String,
    clients: Vec<ClientInfo>,
    export_updates: Vec<ClientExportStatusUpdate>,
    completed: usize,
    total: usize,
    reset: bool,
    client_names: Vec<String>,
    partial: bool,
    removed_names: Vec<String>,
}

#[derive(Debug, Serialize, Clone)]
struct ClientsChanged {
    project_root: String,
    client_names: Vec<String>,
    all_clients: bool,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq, Hash)]
struct VideoFingerprint {
    size: u64,
    modified: std::time::SystemTime,
}

#[derive(Debug, Serialize, Deserialize)]
struct FinalPromotionRecord {
    source_filename: String,
    version: u32,
    final_filename: String,
    source: VideoFingerprint,
    published: VideoFingerprint,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    migrated: bool,
}

#[derive(Debug, Serialize, Deserialize)]
struct FinalPromotionAttempt {
    source_filename: String,
    version: u32,
}

const FINAL_PROMOTION_RECORD: &str = ".pepper-final.json";
const FINAL_PROMOTION_ATTEMPT: &str = ".pepper-publish-attempt.json";
const APPROVAL_PROGRESS_STALE_AFTER: Duration = Duration::from_secs(300);
const UNVERSIONED_EXPORT_HANDOFF_WINDOW: Duration = Duration::from_secs(600);

fn approval_progress_marker_is_active(marker_path: &Path) -> bool {
    fs::metadata(marker_path)
        .and_then(|metadata| metadata.modified())
        .is_ok_and(|modified| {
            std::time::SystemTime::now()
                .duration_since(modified)
                .map(|age| age <= APPROVAL_PROGRESS_STALE_AFTER)
                .unwrap_or(true)
        })
}

fn approval_progress_phase(marker_path: &Path) -> Option<String> {
    if !approval_progress_marker_is_active(marker_path) {
        return None;
    }
    #[derive(Deserialize)]
    struct ProgressMarker {
        phase: Option<String>,
    }
    fs::read(marker_path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<ProgressMarker>(&bytes).ok())
        .and_then(|progress| progress.phase)
}

fn approval_version_from_progress_filename(filename: &str) -> Option<u32> {
    let marker = filename.to_ascii_uppercase();
    let approval_index = marker.find("_APPROVAL_1080P_WM_TC")?;
    let source_stem = &filename[..approval_index];
    versioned_stem(source_stem)
        .ok()
        .map(|(_, version)| version.unwrap_or(1))
}

fn is_adobe_export_intermediate(path: &Path) -> bool {
    // Premiere can leave the active mux stream beside its target as
    // `MASTER.mp4._00_` while the clean export is still being written.
    if let Some(filename) = path.file_name().and_then(|name| name.to_str()) {
        if let Some((target, sequence)) = filename.rsplit_once("._") {
            let sequence = sequence.strip_suffix('_').unwrap_or(sequence);
            let target_is_video = Path::new(target)
                .extension()
                .is_some_and(|ext| ["mp4", "mov", "mxf"].iter().any(|candidate| ext.eq_ignore_ascii_case(candidate)));
            if target_is_video && !sequence.is_empty() && sequence.bytes().all(|byte| byte.is_ascii_digit()) {
                return true;
            }
        }
    }
    if !path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("m4v")) {
        return false;
    }
    let Some(stem) = path.file_stem().and_then(|stem| stem.to_str()) else {
        return false;
    };
    let mut parts = stem.rsplitn(3, '.');
    let numeric = |part: Option<&str>| part.is_some_and(|part| {
        !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit())
    });
    numeric(parts.next()) && numeric(parts.next())
        && parts.next().is_some_and(|base| !base.is_empty())
}

fn has_adobe_export_intermediate(exports_dir: &Path) -> bool {
    fs::read_dir(exports_dir).ok().into_iter().flatten().flatten().any(|entry| {
        entry.file_type().is_ok_and(|kind| kind.is_file())
            && is_adobe_export_intermediate(&entry.path())
    })
}

// Match the Render Pool's MP4 intake and creation cutoff. Only live render
// markers expire. A finished source can wait indefinitely for a worker.
pub(crate) fn waiting_source(exports: &Path) -> Option<String> {
    let cutoff = std::time::UNIX_EPOCH + Duration::from_secs(1_792_080_203);
    fs::read_dir(exports).ok()?.flatten().filter_map(|entry| {
        let path = entry.path();
        if !path.extension()?.eq_ignore_ascii_case("mp4") || !entry.file_type().ok()?.is_file() {
            return None;
        }
        let stem = path.file_stem()?.to_str()?;
        let upper = stem.to_ascii_uppercase();
        if upper.contains(".PART-") || upper.contains("_APPROVAL_") || upper.ends_with("_APPROVAL")
            || upper.contains("_APPROVAL.") || exports.join("APPROVAL")
                .join(format!("{stem}_APPROVAL_1080p_WM_TC.mp4")).is_file() {
            return None;
        }
        let metadata = entry.metadata().ok()?;
        let modified = metadata.modified().ok()?;
        if metadata.len() == 0 || metadata.created().unwrap_or(modified) < cutoff {
            return None;
        }
        Some((modified, stem.to_owned()))
    }).max().map(|(_, stem)| stem)
}

fn approval_progress_for_client(client_name: &str, client_path: &Path) -> Option<ApprovalProgressStatus> {
    let progress_dir = client_path.join("03_EXPORTS/APPROVAL/JSON/.staging");
    let mut active: Vec<(std::time::SystemTime, PathBuf)> = fs::read_dir(&progress_dir)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            if !entry.file_type().ok()?.is_file()
                || !path.file_name()?.to_string_lossy().ends_with(".progress.json")
                || !approval_progress_marker_is_active(&path)
            {
                return None;
            }
            let modified = entry.metadata().ok()?.modified().ok()?;
            Some((modified, path))
        })
        .collect();
    active.sort_by(|left, right| right.0.cmp(&left.0));
    if let Some((_, marker_path)) = active.into_iter().next() {
        let status = scan_export_status(client_path);
        return Some(ApprovalProgressStatus {
            client_name: client_name.to_string(),
            phase: approval_progress_phase(&marker_path),
            pending_version: marker_path
                .file_name()
                .and_then(|name| name.to_str())
                .and_then(approval_version_from_progress_filename)
                .or(status.latest_version),
        });
    }

    // Older watcher containers do not write JSON progress markers. A recent
    // partial video in approval/.staging still reliably indicates an active render.
    let render_staging = client_path.join("03_EXPORTS/APPROVAL/.staging");
    let entries = fs::read_dir(&render_staging).ok();
    let has_active_render = entries.into_iter().flatten().flatten().any(|entry| {
        let path = entry.path();
        path.file_name()
            .is_some_and(|name| name.to_string_lossy().contains(".part-"))
            && entry.file_type().is_ok_and(|kind| kind.is_file())
            && approval_progress_marker_is_active(&path)
    });
    if has_active_render {
        let pending_version = fs::read_dir(&render_staging)
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|entry| entry.file_name().to_str().map(str::to_string))
            .find_map(|filename| approval_version_from_progress_filename(&filename));
        return Some(ApprovalProgressStatus {
            client_name: client_name.to_string(),
            phase: Some("Rendering approval copy".to_string()),
            pending_version: pending_version.or_else(|| scan_export_status(client_path).latest_version),
        });
    }

    let exports = client_path.join("03_EXPORTS");
    if !has_adobe_export_intermediate(&exports) && waiting_source(&exports).is_none() {
        return None;
    }
    let status = scan_export_status(client_path);
    status.approval_in_progress.then(|| ApprovalProgressStatus {
        client_name: client_name.to_owned(),
        phase: status.approval_progress_phase,
        pending_version: status.approval_progress_version,
    })
}

fn video_fingerprint(path: &Path) -> io::Result<VideoFingerprint> {
    let metadata = fs::metadata(path)?;
    Ok(VideoFingerprint {
        size: metadata.len(),
        modified: metadata.modified()?,
    })
}

fn final_export_filename(client_path: &Path, source_filename: &str) -> Result<String, String> {
    let client_name = client_path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| "Unable to determine the client folder name".to_string())?;
    let extension = Path::new(source_filename)
        .extension()
        .and_then(|ext| ext.to_str())
        .ok_or_else(|| "Source export has no file extension".to_string())?;
    Ok(format!("{client_name}_FINAL.{extension}"))
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct SortEntry {
    timestamp: String,
    username: String,
    mode: String,
    client: String,
    operation: String,
    source_path: String,
    dest_path: String,
    result: String,
    error_message: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct SortResult {
    processed: usize,
    failed: usize,
    skipped: usize,
    entries: Vec<SortEntry>,
    log_path: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct UndoEntry {
    source_path: String,
    dest_path: String,
    operation: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct UndoResult {
    processed: usize,
    failed: usize,
    entries: Vec<UndoEntryResult>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct UndoEntryResult {
    source_path: String,
    dest_path: String,
    result: String,
    error_message: String,
}

#[derive(Debug, Serialize, Clone)]
struct SortProgress {
    processed: usize,
    total: usize,
    current: String,
    result: String,
    bytes_done: u64,
    bytes_total: u64,
}

struct WatchState {
    project: Option<PathBuf>,
    watcher: Option<RecommendedWatcher>,
    stop_tx: Option<mpsc::Sender<()>>,
    thread: Option<JoinHandle<()>>,
}
static WATCH_GENERATION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

const REQUIRED_DIRS: [&str; 4] = ["01_MEDIA", "02_EDIT", "03_EXPORTS", "04_FINAL"];
const WINDOWS_NOT_SAME_DEVICE: i32 = 17;
const VIDEO_EXTENSIONS: [&str; 9] = [
    "mp4", "mov", "mxf", "m4v", "webm", "avi", "mkv", "mpg", "mpeg",
];
const CLIENT_TYPES: [&str; 6] = ["EXHIBITOR", "HUDDLE", "PRODUCT", "MARIYAMEETS", "SOCIAL", "REPORT"];
const TEMPLATE_DIRS: [&str; 15] = [
    "01_MEDIA",
    "01_MEDIA/010_VIDEO_PROXY",
    "01_MEDIA/020_VIDEO_RAW",
    "01_MEDIA/030_AUDIO_CLEAN",
    "01_MEDIA/040_AUDIO_RAW",
    "01_MEDIA/050_STILLS",
    "01_MEDIA/060_MUSIC",
    "01_MEDIA/070_GRAPHICS",
    "01_MEDIA/080_MISCELLANEOUS",
    "01_MEDIA/090_STOCK",
    "02_EDIT",
    "03_EXPORTS",
    "03_EXPORTS/APPROVAL",
    "03_EXPORTS/CLIPS",
    "04_FINAL",
];
const OPTIONAL_LEGACY_DIRS: [&str; 3] = ["070_GRAPHICS", "080_MISCELLANEOUS", "090_STOCK"];

fn destination_for_mode(mode: &str) -> Option<&'static str> {
    match mode {
        "VIDEO PROXY" => Some("01_MEDIA/010_VIDEO_PROXY"),
        "VIDEO RAW" => Some("01_MEDIA/020_VIDEO_RAW"),
        "AUDIO CLEAN" => Some("01_MEDIA/030_AUDIO_CLEAN"),
        "AUDIO RAW" => Some("01_MEDIA/040_AUDIO_RAW"),
        "STILLS" => Some("01_MEDIA/050_STILLS"),
        "EXPORTS" => Some("03_EXPORTS"),
        "APPROVAL EXPORTS" => Some("03_EXPORTS/APPROVAL"),
        _ => None,
    }
}

fn purpose_for_mode(mode: &str) -> Option<&'static str> {
    match mode {
        "VIDEO PROXY" => Some("video_proxy"),
        "VIDEO RAW" => Some("video_raw"),
        "AUDIO CLEAN" => Some("audio_clean"),
        "AUDIO RAW" => Some("audio_raw"),
        "STILLS" => Some("stills"),
        "EXPORTS" => Some("exports"),
        "APPROVAL EXPORTS" => Some("approval"),
        _ => None,
    }
}

fn is_allowed_for_mode(mode: &str, path: &Path) -> bool {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_lowercase())
        .unwrap_or_default();
    if ext.is_empty() {
        return false;
    }
    match mode {
        "VIDEO PROXY" | "VIDEO RAW" => matches!(
            ext.as_str(),
            "mov" | "mp4" | "mxf" | "mkv" | "avi" | "mpg" | "mpeg" | "m4v" | "webm" | "r3d"
        ),
        "AUDIO CLEAN" | "AUDIO RAW" => matches!(
            ext.as_str(),
            "wav" | "mp3" | "aif" | "aiff" | "flac" | "m4a" | "aac" | "ogg" | "opus"
        ),
        "STILLS" => matches!(
            ext.as_str(),
            "jpg" | "jpeg" | "png" | "tif" | "tiff" | "heic" | "heif" | "webp" | "bmp" | "gif"
        ),
        _ => true,
    }
}

fn detect_mode_for_path(path: &Path) -> Option<&'static str> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    if ext.is_empty() {
        return None;
    }
    if ext == "mxf" {
        return Some("VIDEO PROXY");
    }
    if ext == "mp4" {
        return Some("VIDEO RAW");
    }
    let audio = matches!(
        ext.as_str(),
        "wav" | "mp3" | "aif" | "aiff" | "flac" | "m4a" | "aac" | "ogg" | "opus"
    );
    if audio {
        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_uppercase();
        if stem.starts_with("CLEAN") {
            return Some("AUDIO CLEAN");
        }
        return Some("AUDIO RAW");
    }
    let stills = matches!(
        ext.as_str(),
        "jpg" | "jpeg" | "png" | "tif" | "tiff" | "heic" | "heif" | "webp" | "bmp" | "gif"
    );
    if stills {
        return Some("STILLS");
    }
    let video = matches!(
        ext.as_str(),
        "mov" | "mxf" | "mp4" | "mkv" | "avi" | "mpg" | "mpeg" | "m4v" | "webm" | "r3d"
    );
    if video {
        return Some("VIDEO RAW");
    }
    None
}

fn is_video_file(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| {
            VIDEO_EXTENSIONS
                .iter()
                .any(|candidate| ext.eq_ignore_ascii_case(candidate))
        })
        .unwrap_or(false)
}

pub(crate) fn versioned_stem(stem: &str) -> Result<(String, Option<u32>), String> {
    let upper = stem.to_ascii_uppercase();
    let version_marker = upper.char_indices().rev().find_map(|(index, character)| {
        if character != 'V' || index == 0 {
            return None;
        }
        let separator = stem[..index].chars().next_back()?;
        (separator == '_' || separator.is_whitespace()).then_some(index)
    });
    if let Some(index) = version_marker {
        let separator = stem[..index].chars().next_back().expect("version marker has a separator");
        let base_end = index - separator.len_utf8();
        let suffix = &stem[index + 1..];
        if suffix.is_empty() || !suffix.chars().all(|character| character.is_ascii_digit()) {
            return Err(format!("Malformed version suffix in {stem}"));
        }
        let version = suffix
            .parse::<u32>()
            .map_err(|_| format!("Invalid version number in {stem}"))?;
        if version == 0 {
            return Err(format!("Version numbers start at 1: {stem}"));
        }
        return Ok((stem[..base_end].to_string(), Some(version)));
    }
    Ok((stem.to_string(), None))
}

fn scan_video_versions(directory: &Path) -> Result<Vec<ExportVersion>, String> {
    let mut files = scan_video_versions_in(directory, directory)?;
    files.extend(scan_video_versions_in(
        directory,
        &directory.join("APPROVAL/PENDING"),
    )?);
    // A source export is not a deliverable until its approval copy has been
    // created. Keep it pending regardless of whether the watcher has created
    // APPROVAL yet; scan_approval_progress exposes it with the pending spinner.
    let approval_dir = directory.join("APPROVAL");
    files.retain(|file| {
        let relative_path = Path::new(&file.relative_path);
        let components: Vec<String> = relative_path
            .components()
            .map(|component| component.as_os_str().to_string_lossy().to_string())
            .collect();
        let is_source_root = components.len() == 1;
        let is_pending_source = components.len() == 3
            && components[0].eq_ignore_ascii_case("APPROVAL")
            && components[1].eq_ignore_ascii_case("PENDING");
        if !is_source_root && !is_pending_source {
            return true;
        }
        let stem = Path::new(&file.filename)
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or_default();
        let expected = format!("{stem}_APPROVAL_1080p_WM_TC.mp4");
        approval_dir.join(expected).is_file()
    });
    let versioned_bases: HashSet<String> = files
        .iter()
        .filter_map(|file| {
            let stem = Path::new(&file.filename).file_stem()?.to_str()?;
            versioned_stem(stem).ok().and_then(|(base, version)| {
                version.map(|_| base.to_lowercase())
            })
        })
        .collect();
    let recent_unversioned_roots: Vec<String> = files
        .iter()
        .filter_map(|file| {
            if Path::new(&file.relative_path).components().count() != 1 {
                return None;
            }
            let stem = Path::new(&file.filename).file_stem()?.to_str()?;
            if versioned_stem(stem).ok()?.1.is_some() {
                return None;
            }
            let modified = fs::metadata(directory.join(&file.relative_path))
                .and_then(|metadata| metadata.modified())
                .ok()?;
            let age = std::time::SystemTime::now().duration_since(modified).ok()?;
            (age <= UNVERSIONED_EXPORT_HANDOFF_WINDOW).then(|| file.relative_path.clone())
        })
        .collect();
    // While the watcher is qualifying a new raw export, keep the previous
    // canonical version visible instead of reporting a false deliverable conflict.
    if versioned_bases.len() == 1 && recent_unversioned_roots.len() == 1 {
        let in_flight_path = &recent_unversioned_roots[0];
        files.retain(|file| &file.relative_path != in_flight_path);
    }
    validate_video_versions(files)
}

fn include_superseded_versions(active: &[ExportVersion], exports_dir: &Path) -> Vec<ExportVersion> {
    // Superseded approval sources remain useful in the version player, but are
    // deliberately excluded from the active list used for publishing.
    let superseded_dir = exports_dir.join("APPROVAL/PENDING/_SUPERSEDED");
    let Ok(superseded) = scan_video_versions_in(exports_dir, &superseded_dir) else {
        return active.to_vec();
    };
    let active_base = active.first().and_then(|version| {
        Path::new(&version.filename)
            .file_stem()
            .and_then(|stem| stem.to_str())
            .and_then(|stem| versioned_stem(stem).ok())
            .map(|(base, _)| base.to_lowercase())
    });
    let mut versions = active.to_vec();
    for version in superseded {
        let Some((base, _)) = Path::new(&version.filename)
            .file_stem()
            .and_then(|stem| stem.to_str())
            .and_then(|stem| versioned_stem(stem).ok())
        else {
            continue;
        };
        if active_base
            .as_ref()
            .is_some_and(|active_base| !base.eq_ignore_ascii_case(active_base))
            || versions.iter().any(|current| {
                current.relative_path.eq_ignore_ascii_case(&version.relative_path)
                    || current.version == version.version
            })
        {
            continue;
        }
        versions.push(version);
    }
    versions.sort_by(|left, right| {
        left.version
            .cmp(&right.version)
            .then_with(|| left.filename.to_lowercase().cmp(&right.filename.to_lowercase()))
    });
    versions
}

fn scan_video_versions_in(root: &Path, directory: &Path) -> Result<Vec<ExportVersion>, String> {
    let entries = match fs::read_dir(directory) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(format!("Unable to read {}: {error}", directory.display())),
    };

    let mut files = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|error| error.to_string())?;
        let metadata = entry.metadata().map_err(|error| error.to_string())?;
        if !metadata.is_file() || !is_video_file(&entry.path()) {
            continue;
        }
        let path = entry.path();
        let stem = path
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or_default();
        // Approval renders and NLE intermediates are never promotion sources.
        let upper = stem.to_ascii_uppercase();
        if upper.contains("_APPROVAL") || upper.contains(".PART-")
            || is_adobe_export_intermediate(&path) {
            continue;
        }
        let (_, version) = versioned_stem(stem)?;
        files.push(ExportVersion {
            size: Some(metadata.len()),
            version: version.unwrap_or(1),
            filename: entry.file_name().to_string_lossy().to_string(),
            relative_path: path
                .strip_prefix(root)
                .map_err(|error| error.to_string())?
                .to_string_lossy()
                .to_string(),
            added_at: chrono::DateTime::<chrono::Utc>::from(
                metadata
                    .created()
                    .or_else(|_| metadata.modified())
                    .map_err(|error| error.to_string())?,
            )
            .to_rfc3339(),
            frameio: None,
        });
    }
    Ok(files)
}

fn frameio_sidecar_path(video_path: &Path) -> PathBuf {
    let filename = video_path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| "approval-video".to_string());
    video_path.with_file_name(format!("{filename}.frameio.json"))
}

fn read_frameio_record(video_path: &Path) -> Option<FrameIoRecord> {
    let metadata = fs::metadata(video_path).ok()?;
    let modified_nanos = metadata
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_nanos();
    let adjacent_sidecar = frameio_sidecar_path(video_path);
    let mut sidecars = vec![adjacent_sidecar.clone()];
    if video_path
        .parent()
        .and_then(Path::file_name)
        .is_some_and(|name| name.to_string_lossy().eq_ignore_ascii_case("SUPERSEDED"))
    {
        if let Some(legacy_sidecar) = video_path
            .parent()
            .and_then(Path::parent)
            .map(|approval_dir| approval_dir.join(adjacent_sidecar.file_name().unwrap_or_default()))
        {
            sidecars.push(legacy_sidecar);
        }
    }
    for sidecar in sidecars {
        let Ok(bytes) = fs::read(sidecar) else { continue; };
        let Ok(record) = serde_json::from_slice::<FrameIoRecord>(&bytes) else { continue; };
        if record.source_size == metadata.len() && record.source_modified_nanos == modified_nanos {
            return Some(record);
        }
    }
    None
}

fn scan_approval_versions(exports_dir: &Path) -> Result<Vec<ExportVersion>, String> {
    let approval_dir = exports_dir.join("APPROVAL");
    let mut files = Vec::new();
    let mut approval_dirs = vec![approval_dir.clone(), approval_dir.join("SUPERSEDED")];
    if let Ok(entries)=fs::read_dir(approval_dir.join("SUPERSEDED")){
        approval_dirs.extend(entries.flatten().filter(|entry|entry.file_type().is_ok_and(|kind|kind.is_dir())&&entry.file_name().to_string_lossy().starts_with("IDENTITY-")).map(|entry|entry.path()));
    }
    for directory in approval_dirs {
        let entries = match fs::read_dir(&directory) {
            Ok(entries) => entries,
            Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
            Err(error) => return Err(format!("Unable to read {}: {error}", directory.display())),
        };
        for entry in entries {
            let entry = entry.map_err(|error| error.to_string())?;
            let metadata = entry.metadata().map_err(|error| error.to_string())?;
            let path = entry.path();
            if !metadata.is_file() || !is_video_file(&path) {
                continue;
            }
            let stem = path.file_stem().and_then(|value| value.to_str()).unwrap_or_default();
            // Only the watcher’s finalized, watermarked approval render is a
            // deliverable. This excludes source copies, staging/partial names,
            // and other files that merely contain the word APPROVAL.
            const APPROVAL_SUFFIX: &str = "_APPROVAL_1080P_WM_TC";
            let upper_stem = stem.to_ascii_uppercase();
            let Some(source_stem) = upper_stem.strip_suffix(APPROVAL_SUFFIX).map(|_| &stem[..stem.len() - APPROVAL_SUFFIX.len()]) else {
                continue;
            };
            if metadata.len() == 0 {
                continue;
            }
            let (_, version) = versioned_stem(source_stem)?;
            let relative_path = path
                .strip_prefix(exports_dir)
                .map_err(|error| error.to_string())?
                .to_string_lossy()
                .to_string();
            files.push(ExportVersion {
            size: Some(metadata.len()),
                version: version.unwrap_or(1),
                filename: entry.file_name().to_string_lossy().to_string(),
                relative_path,
                added_at: chrono::DateTime::<chrono::Utc>::from(
                    metadata.created().or_else(|_| metadata.modified()).map_err(|error| error.to_string())?,
                ).to_rfc3339(),
                frameio: read_frameio_record(&path),
            });
        }
    }
    files.sort_by(|left, right| {
        let left_superseded = left.relative_path.split(['\\', '/']).any(|part| part.eq_ignore_ascii_case("SUPERSEDED"));
        let right_superseded = right.relative_path.split(['\\', '/']).any(|part| part.eq_ignore_ascii_case("SUPERSEDED"));
        right.version.cmp(&left.version)
            .then_with(|| left_superseded.cmp(&right_superseded))
            .then_with(|| right.added_at.cmp(&left.added_at))
            .then_with(|| left.filename.to_lowercase().cmp(&right.filename.to_lowercase()))
    });
    let mut seen_names = HashSet::new();
    files.retain(|file| file.relative_path.contains("IDENTITY-") || seen_names.insert(file.filename.to_lowercase()));
    Ok(files)
}

fn validate_video_versions(files: Vec<ExportVersion>) -> Result<Vec<ExportVersion>, String> {
    let mut normalized_stem: Option<String> = None;
    let mut unversioned = Vec::new();
    let mut versioned = Vec::new();
    for file in files {
        let stem = Path::new(&file.filename)
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or_default();
        let (base, version) = versioned_stem(stem)?;
        let normalized = base.to_lowercase();
        if let Some(previous) = &normalized_stem {
            if previous != &normalized {
                return Err(
                    "Multiple video deliverables found; choose one deliverable per client folder"
                        .to_string(),
                );
            }
        } else {
            normalized_stem = Some(normalized);
        }
        match version {
            Some(_) => versioned.push(file),
            None => unversioned.push(file),
        }
    }

    if unversioned.len() > 1 {
        return Err("Multiple unversioned video exports found".to_string());
    }
    let mut files = if versioned.is_empty() {
        unversioned
    } else {
        // A lone unversioned source with the same base name is the original V1.
        // This supports folders that gained explicit _V2, _V3, etc. suffixes later.
        let mut files = versioned;
        if let Some(mut original) = unversioned.into_iter().next() {
            original.version = 1;
            files.push(original);
        }
        files
    };
    files.sort_by(|a, b| {
        a.version
            .cmp(&b.version)
            .then_with(|| a.filename.to_lowercase().cmp(&b.filename.to_lowercase()))
    });
    for pair in files.windows(2) {
        if pair[0].version == pair[1].version {
            return Err(format!("Duplicate export version V{}", pair[0].version));
        }
    }
    Ok(files)
}

fn scan_export_status(client_path: &Path) -> ExportStatus {
    let exports_dir = client_path.join("03_EXPORTS");
    let final_dir = client_path.join("04_FINAL");
    let (exports, issue) = match scan_video_versions(&exports_dir) {
        Ok(versions) => (versions, None),
        Err(issue) => (Vec::new(), Some(issue)),
    };
    let display_versions = include_superseded_versions(&exports, &exports_dir);
    let approval_versions = scan_approval_versions(&exports_dir).unwrap_or_default();
    let latest = exports.last();
    let mut final_files: Vec<(String, std::time::SystemTime)> = fs::read_dir(&final_dir)
        .ok()
        .filter(|_| !client_path.join(".pepper-thumbnail-attempt.json").exists())
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            if !entry.file_type().ok()?.is_file() || !is_video_file(&path) {
                return None;
            }
            Some((
                entry.file_name().to_string_lossy().to_string(),
                entry.metadata().ok()?.modified().ok()?,
            ))
        })
        .collect();
    final_files.sort_by(|left, right| right.1.cmp(&left.1));
    let promotion_record = fs::read(final_dir.join(FINAL_PROMOTION_RECORD))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<FinalPromotionRecord>(&bytes).ok())
        .filter(|record| {
            // Only use the record for the expected client filename and unchanged published video.
            (record.migrated
                || final_export_filename(client_path, &record.source_filename).as_deref()
                    == Ok(record.final_filename.as_str()))
                && video_fingerprint(&final_dir.join(&record.final_filename))
                    .ok()
                    .as_ref()
                    == Some(&record.published)
        });
    let approval_ready = latest.is_some_and(|export| {
        let source_stem = Path::new(&export.filename)
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or_default();
        let expected = format!("{source_stem}_APPROVAL_1080p_WM_TC.mp4");
        exports_dir.join("APPROVAL").join(expected).is_file()
    });
    let clean_export_in_progress = has_adobe_export_intermediate(&exports_dir);
    let waiting = if !clean_export_in_progress && final_files.is_empty() {
        waiting_source(&exports_dir)
    } else { None };
    let approval_in_progress = clean_export_in_progress || waiting.is_some() || latest.is_some_and(|export| {
        let source_stem = Path::new(&export.filename)
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or_default();
        let review_name = format!("{source_stem}_APPROVAL_1080p_WM_TC.mp4.progress.json");
        let marker = exports_dir.join("APPROVAL/JSON/.staging").join(review_name);
        approval_progress_marker_is_active(&marker)
    });
    let approval_progress_phase = if clean_export_in_progress {
        Some("Clean export in progress".to_string())
    } else if waiting.is_some() {
        Some("Waiting for approval".to_string())
    } else {
        latest.and_then(|export| {
            let source_stem = Path::new(&export.filename).file_stem()?.to_str()?;
            let review_name = format!("{source_stem}_APPROVAL_1080p_WM_TC.mp4.progress.json");
            let marker = exports_dir.join("APPROVAL/JSON/.staging").join(review_name);
            approval_progress_phase(&marker)
        })
    };
    let approval_progress_version = if let Some(version) = waiting.as_deref()
        .and_then(|stem| versioned_stem(stem).ok()?.1) {
        Some(version)
    } else if clean_export_in_progress || waiting.is_some() {
        Some(display_versions.iter().chain(&approval_versions)
            .map(|export| export.version)
            .chain(promotion_record.as_ref().map(|record| record.version))
            .max().unwrap_or(0).saturating_add(1))
    } else {
        approval_in_progress
            .then(|| latest.map(|export| export.version))
            .flatten()
    };
    let recorded_current = latest.is_some_and(|export| {
        promotion_record.as_ref().is_some_and(|record| {
            record.source_filename == export.filename
                && record.version == export.version
                && video_fingerprint(&exports_dir.join(&export.relative_path))
                    .ok()
                    .as_ref()
                    == Some(&record.source)
        })
    });
    let attempt_path = final_dir.join(FINAL_PROMOTION_ATTEMPT);
    let publish_failed = latest.is_some_and(|export| {
        if recorded_current {
            return false;
        }
        let attempt_matches = match fs::read(&attempt_path) {
            Ok(bytes) => serde_json::from_slice::<FinalPromotionAttempt>(&bytes)
                .map(|attempt| attempt.source_filename == export.filename && attempt.version == export.version)
                .unwrap_or(true),
            Err(_) => false,
        };
        let stage_prefix = format!("{}.", export.filename);
        let abandoned_stage = fs::read_dir(final_dir.join(".staging"))
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .any(|entry| entry.file_name().to_string_lossy().starts_with(&stage_prefix));
        attempt_matches || abandoned_stage
    });
    // Older promotions renamed the video without recording its source version.
    // Verify those copies by content; cache unchanged pairs to avoid rereading NAS videos.
    let verified_legacy = if promotion_record.is_none() {
        final_files.iter().find_map(|file| {
            exports.iter().rev().find_map(|export| {
                let source_stem = Path::new(&export.filename).file_stem()?.to_str()?;
                let (base, _) = versioned_stem(source_stem).ok()?;
                let final_stem = Path::new(&file.0).file_stem()?.to_str()?;
                let matches_name = final_stem.eq_ignore_ascii_case(&format!("{base}_FINAL"))
                    || final_export_filename(client_path, &export.filename)
                        .is_ok_and(|name| name.eq_ignore_ascii_case(&file.0));
                (matches_name
                    && cached_files_match(
                        &exports_dir.join(&export.relative_path),
                        &final_dir.join(&file.0),
                    )
                    .unwrap_or(false))
                .then_some((file, export))
            })
        })
    } else {
        None
    };
    let matching_final = latest.and_then(|export| {
        final_files.iter().find(|(name, _)| {
            (recorded_current
                && promotion_record
                    .as_ref()
                    .is_some_and(|record| name == &record.final_filename))
                || name.eq_ignore_ascii_case(&export.filename)
                || verified_legacy.is_some_and(|(file, source)| {
                    name == &file.0 && source.filename == export.filename
                })
        })
    });
    let recorded_final = promotion_record.as_ref().and_then(|record| {
        final_files
            .iter()
            .find(|(name, _)| name == &record.final_filename)
    });
    let final_file = matching_final
        .or(recorded_final)
        .or(verified_legacy.map(|(file, _)| file))
        .or_else(|| final_files.first());
    let final_filename = final_file.map(|(name, _)| name.clone());
    let final_published_at = final_file.and_then(|(name, _)| {
        promotion_record
            .as_ref()
            .filter(|record| record.final_filename.as_str() == name.as_str())
            .and_then(|record| record.published_at.clone())
    }).or_else(|| final_file.and_then(|(name, _)| {
        let metadata = fs::metadata(final_dir.join(name)).ok()?;
        let created = metadata.created().or_else(|_| metadata.modified()).ok()?;
        Some(chrono::DateTime::<chrono::Utc>::from(created).to_rfc3339())
    }));
    let final_version = final_file.and_then(|(name, _)| {
        if let Some(record) = promotion_record
            .as_ref()
            .filter(|record| &record.final_filename == name)
        {
            return Some(record.version);
        }
        if let Some((_, export)) = verified_legacy.filter(|(file, _)| &file.0 == name) {
            return Some(export.version);
        }
        if final_export_filename(client_path, name)
            .is_ok_and(|canonical| canonical.eq_ignore_ascii_case(name))
        {
            return None;
        }
        Path::new(name)
            .file_stem()
            .and_then(|value| value.to_str())
            .and_then(|stem| versioned_stem(stem).ok())
            .and_then(|(_, version)| version)
    });
    let final_current = matching_final.is_some();
    let latest_version = latest.map(|export| export.version);
    let latest_filename = latest.map(|export| export.filename.clone());
    ExportStatus {
        edit_ms: None,
        project_added_ms: None,
        draft_ms: None,
        details_ms: None,
        import_ms: None,
        publish_attempt_ms: if publish_failed {
            fs::metadata(&attempt_path).and_then(|m| m.modified()).ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64)
        } else { None },
        versions: display_versions,
        approval_company: approval_versions.first().and_then(|v| approval_company(&exports_dir, v)),
        approval_versions,
        latest_version,
        latest_filename,
        approval_ready,
        approval_in_progress,
        approval_progress_phase,
        approval_progress_version,
        final_version,
        final_filename,
        final_published_at,
        final_current,
        publish_failed,
        issue,
    }
}

fn files_match(left: &Path, right: &Path) -> io::Result<bool> {
    let mut left = fs::File::open(left)?;
    let mut right = fs::File::open(right)?;
    let mut left_buffer = vec![0u8; 1024 * 1024];
    let mut right_buffer = vec![0u8; 1024 * 1024];
    loop {
        let left_read = left.read(&mut left_buffer)?;
        if left_read == 0 {
            return Ok(right.read(&mut right_buffer[..1])? == 0);
        }
        if let Err(error) = right.read_exact(&mut right_buffer[..left_read]) {
            return if error.kind() == io::ErrorKind::UnexpectedEof {
                Ok(false)
            } else {
                Err(error)
            };
        }
        if left_buffer[..left_read] != right_buffer[..left_read] {
            return Ok(false);
        }
    }
}

fn copy_with_sha256_progress(
    source: &Path,
    destination: &Path,
    mut on_progress: impl FnMut(u64, u64),
) -> io::Result<(u64, String)> {
    let total = fs::metadata(source)?.len();
    let mut input = fs::File::open(source)?;
    let mut output = fs::File::create(destination)?;
    let mut digest = Sha256::new();
    let mut buffer = vec![0u8; 1024 * 1024];
    let mut copied = 0u64;
    loop {
        let read = input.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        output.write_all(&buffer[..read])?;
        digest.update(&buffer[..read]);
        copied += read as u64;
        on_progress(copied, total);
    }
    Ok((copied, format!("{:x}", digest.finalize())))
}

fn sha256_file(path: &Path) -> io::Result<String> {
    sha256_file_progress(path, |_, _| {})
}

fn sha256_file_progress(
    path: &Path,
    mut on_progress: impl FnMut(u64, u64),
) -> io::Result<String> {
    let mut file = fs::File::open(path)?;
    let mut digest = Sha256::new();
    let mut buffer = vec![0u8; 1024 * 1024];
    let total = file.metadata()?.len();
    let mut processed = 0u64;
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        digest.update(&buffer[..read]);
        processed += read as u64;
        on_progress(processed, total);
    }
    Ok(format!("{:x}", digest.finalize()))
}

type FinalComparisonKey = (PathBuf, VideoFingerprint, PathBuf, VideoFingerprint);
static FINAL_COMPARISONS: OnceLock<Mutex<HashMap<FinalComparisonKey, bool>>> = OnceLock::new();

fn cached_files_match(source: &Path, final_file: &Path) -> io::Result<bool> {
    let key = (
        source.to_path_buf(),
        video_fingerprint(source)?,
        final_file.to_path_buf(),
        video_fingerprint(final_file)?,
    );
    if key.1.size != key.3.size {
        return Ok(false);
    }
    let cache = FINAL_COMPARISONS.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some(matches) = cache.lock().ok().and_then(|cache| cache.get(&key).copied()) {
        return Ok(matches);
    }
    let matches = files_match(source, final_file)?;
    if video_fingerprint(source)? != key.1 || video_fingerprint(final_file)? != key.3 {
        return Ok(false);
    }
    if let Ok(mut cache) = cache.lock() {
        if cache.len() >= 256 {
            cache.clear();
        }
        cache.insert(key, matches);
    }
    Ok(matches)
}

#[cfg(test)]
fn promote_latest_export_for_client(
    client_path: &Path,
    expected_filename: Option<&str>,
) -> Result<String, String> {
    promote_latest_export_for_client_with_progress(client_path, expected_filename, |_, _| {})
}

fn promote_latest_export_for_client_with_progress(
    client_path: &Path,
    expected_filename: Option<&str>,
    mut on_progress: impl FnMut(u64, u64),
) -> Result<String, String> {
    if thumbnail::enabled(client_path) { return Err("Open Delivery to preview and publish the complete package.".into()); }
    let exports_dir = client_path.join("03_EXPORTS");
    let final_dir = client_path.join("04_FINAL");
    let versions = scan_video_versions(&exports_dir)?;
    let latest = versions
        .last()
        .ok_or_else(|| "No video export is available to promote".to_string())?;
    if expected_filename.is_some_and(|expected| expected != latest.filename) {
        return Err("The latest export changed. Refresh and confirm promotion again.".to_string());
    }
    fs::create_dir_all(&final_dir)
        .map_err(|error| format!("Unable to create FINAL folder: {error}"))?;
    let source = exports_dir.join(&latest.relative_path);
    let final_filename = final_export_filename(client_path, &latest.filename)?;
    let destination = final_dir.join(&final_filename);
    if source.canonicalize().ok() == destination.canonicalize().ok() {
        return Err("Export and FINAL paths unexpectedly resolve to the same file".to_string());
    }

    let staging_dir = final_dir.join(".staging");
    fs::create_dir_all(&staging_dir)
        .map_err(|error| format!("Unable to create FINAL staging folder: {error}"))?;
    let stage_stamp = chrono::Utc::now().format("%Y%m%d_%H%M%S_%3f");
    let stage = staging_dir.join(format!(
        "{}.{}.{}.part",
        latest.filename,
        std::process::id(),
        stage_stamp
    ));
    let attempt = FinalPromotionAttempt {
        source_filename: latest.filename.clone(),
        version: latest.version,
    };
    fs::write(
        final_dir.join(FINAL_PROMOTION_ATTEMPT),
        serde_json::to_vec(&attempt).map_err(|error| error.to_string())?,
    )
    .map_err(|error| format!("Unable to record FINAL publish attempt: {error}"))?;
    let source_before =
        fs::metadata(&source).map_err(|error| format!("Unable to read export: {error}"))?;
    let total_work = source_before.len().saturating_mul(2);
    let (copied, source_digest) = match copy_with_sha256_progress(&source, &stage, |copied, _| {
        on_progress(copied, total_work);
    }) {
        Ok(copied) => copied,
        Err(error) => {
            let _ = fs::remove_file(&stage);
            return Err(format!("Unable to stage FINAL copy: {error}"));
        }
    };
    let validation = (|| -> Result<bool, String> {
        let source_after = fs::metadata(&source).map_err(|error| error.to_string())?;
        let staged = fs::metadata(&stage).map_err(|error| error.to_string())?;
        if copied != source_before.len()
            || staged.len() != source_before.len()
            || source_after.len() != source_before.len()
            || source_after.modified().ok() != source_before.modified().ok()
        {
            return Ok(false);
        }
        let staged_digest = sha256_file_progress(&stage, |validated, _| {
            on_progress(source_before.len().saturating_add(validated), total_work);
        }).map_err(|error| error.to_string())?;
        Ok(source_digest == staged_digest)
    })();
    match validation {
        Ok(true) => {}
        Ok(false) => {
            let _ = fs::remove_file(&stage);
            return Err("Staged copy validation failed; source export was preserved".to_string());
        }
        Err(error) => {
            let _ = fs::remove_file(&stage);
            return Err(format!("Unable to validate staged copy: {error}"));
        }
    }
    if let Err(error) = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(&stage)
        .and_then(|file| file.sync_all())
    {
        let _ = fs::remove_file(&stage);
        return Err(format!("Unable to flush staged FINAL copy: {error}"));
    }

    let staged_record = stage.with_extension("record.part");
    let record_result = (|| -> Result<(), String> {
        let record = FinalPromotionRecord {
            source_filename: latest.filename.clone(),
            version: latest.version,
            final_filename: final_filename.clone(),
            source: VideoFingerprint {
                size: source_before.len(),
                modified: source_before
                    .modified()
                    .map_err(|error| error.to_string())?,
            },
            published: video_fingerprint(&stage).map_err(|error| error.to_string())?,
            published_at: Some(chrono::Utc::now().to_rfc3339()),
            migrated: false,
        };
        let bytes = serde_json::to_vec_pretty(&record).map_err(|error| error.to_string())?;
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&staged_record)
            .map_err(|error| error.to_string())?;
        file.write_all(&bytes)
            .and_then(|()| file.sync_all())
            .map_err(|error| error.to_string())
    })();
    if let Err(error) = record_result {
        let _ = fs::remove_file(&stage);
        let _ = fs::remove_file(&staged_record);
        return Err(format!("Unable to stage FINAL version record: {error}"));
    }

    let mut archive_files: Vec<PathBuf> = match fs::read_dir(&final_dir) {
        Ok(entries) => entries,
        Err(error) => {
            let _ = fs::remove_file(&stage);
            let _ = fs::remove_file(&staged_record);
            return Err(format!("Unable to scan FINAL folder: {error}"));
        }
    }
    .filter_map(Result::ok)
    .filter_map(|entry| {
        let path = entry.path();
        (entry.file_type().ok()?.is_file() && is_video_file(&path)).then_some(path)
    })
    .collect();
    let record_path = final_dir.join(FINAL_PROMOTION_RECORD);
    if record_path.is_file() {
        archive_files.push(record_path.clone());
    }
    let archive_dir = if archive_files.is_empty() {
        None
    } else {
        let archive_root = final_dir.join("_ARCHIVE");
        if let Err(error) = fs::create_dir_all(&archive_root) {
            let _ = fs::remove_file(&stage);
            let _ = fs::remove_file(&staged_record);
            return Err(format!("Unable to create FINAL archive: {error}"));
        }
        let archive_stamp = chrono::Utc::now().format("%Y%m%d_%H%M%S").to_string();
        let mut candidate = archive_root.join(&archive_stamp);
        let mut suffix = 2;
        while candidate.exists() {
            candidate = archive_root.join(format!("{}_{}", archive_stamp, suffix));
            suffix += 1;
        }
        if let Err(error) = fs::create_dir(&candidate) {
            let _ = fs::remove_file(&stage);
            let _ = fs::remove_file(&staged_record);
            return Err(format!("Unable to create FINAL archive folder: {error}"));
        }
        Some(candidate)
    };
    let mut archived = Vec::new();
    if let Some(folder) = &archive_dir {
        for path in &archive_files {
            let target = folder.join(path.file_name().unwrap_or_default());
            if let Err(error) = fs::rename(path, &target) {
                for (original, moved) in archived.iter().rev() {
                    let _ = fs::rename(moved, original);
                }
                let _ = fs::remove_file(&stage);
                let _ = fs::remove_file(&staged_record);
                return Err(format!("Unable to archive existing FINAL video: {error}"));
            }
            archived.push((path.clone(), target));
        }
    }
    if let Err(error) = fs::rename(&stage, &destination) {
        for (original, moved) in archived.iter().rev() {
            let _ = fs::rename(moved, original);
        }
        let _ = fs::remove_file(&stage);
        let _ = fs::remove_file(&staged_record);
        return Err(format!("Unable to publish staged FINAL video: {error}"));
    }
    if let Err(error) = fs::rename(&staged_record, &record_path) {
        let _ = fs::remove_file(&destination);
        for (original, moved) in archived.iter().rev() {
            let _ = fs::rename(moved, original);
        }
        let _ = fs::remove_file(&staged_record);
        return Err(format!("Unable to publish FINAL version record: {error}"));
    }
    let _ = fs::remove_file(final_dir.join(FINAL_PROMOTION_ATTEMPT));
    // A missing or unavailable inbox never changes the outcome of Publish.
    // Recovery discovery also handles clients published by older PCs.
    let _ = signal_thumbnail(client_path);
    Ok(format!(
        "Promoted {} to {}{}",
        latest.filename,
        final_filename,
        archive_dir
            .map(|path| format!("; previous videos archived in {}", path.display()))
            .unwrap_or_default()
    ))
}

fn signal_thumbnail(client: &Path) -> std::io::Result<()> {
    if thumbnail::enabled(client) { return Ok(()); }
    if !workspace::client_output_enabled(client, "thumbnail") {
        return Ok(());
    }
    for root in client.ancestors().skip(2) {
        if !root.ends_with("Production") { continue; }
        let inbox = root.join(".pepper/render-pool/v1/thumbnail-inbox");
        if !inbox.is_dir() { break; }
        let id = uuid::Uuid::new_v4().simple().to_string();
        let temp = inbox.join(format!("{id}.tmp"));
        let key = client.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
        fs::write(&temp, key)?;
        fs::rename(temp, inbox.join(format!("{id}.json")))?;
        break;
    }
    Ok(())
}

fn unpublish_final_for_client(client_path: &Path) -> Result<String, String> {
    let final_dir = client_path.join("04_FINAL");
    if !final_dir.is_dir() {
        return Err("This client has no published FINAL to unpublish".to_string());
    }
    let status = scan_export_status(client_path);
    let mut paths: Vec<PathBuf> = fs::read_dir(&final_dir)
        .map_err(|error| format!("Unable to scan FINAL folder: {error}"))?
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let path = entry.path();
            (entry.file_type().ok()?.is_file()
                && (is_video_file(&path)
                    && status.final_filename.as_deref() == path.file_name().and_then(|name| name.to_str())
                    || path.file_name().and_then(|name| name.to_str()) == Some(FINAL_PROMOTION_RECORD)))
                .then_some(path)
        })
        .collect();
    if paths.is_empty() {
        return Err("No published FINAL file was found to unpublish".to_string());
    }
    paths.sort();
    let archive_root = final_dir.join("_ARCHIVE");
    fs::create_dir_all(&archive_root)
        .map_err(|error| format!("Unable to create FINAL archive: {error}"))?;
    let stamp = chrono::Utc::now().format("%Y%m%d_%H%M%S_%3f").to_string();
    let mut archive = archive_root.join(stamp);
    let mut suffix = 2;
    while archive.exists() {
        archive = archive_root.join(format!("{}_{}", archive.file_name().unwrap_or_default().to_string_lossy(), suffix));
        suffix += 1;
    }
    fs::create_dir(&archive).map_err(|error| format!("Unable to create unpublish archive: {error}"))?;
    let mut moved: Vec<(PathBuf, PathBuf)> = Vec::new();
    for path in &paths {
        let target = archive.join(path.file_name().unwrap_or_default());
        if let Err(error) = fs::rename(path, &target) {
            for (original, archived) in moved.iter().rev() {
                let _ = fs::rename(archived, original);
            }
            let _ = fs::remove_dir(&archive);
            return Err(format!("Unable to archive published FINAL: {error}"));
        }
        moved.push((path.clone(), target));
    }
    let _ = fs::remove_file(final_dir.join(FINAL_PROMOTION_ATTEMPT));
    Ok(format!("Unpublished FINAL; archived in {}", archive.display()))
}

pub fn migrate_existing_finals(project_root: &Path) -> Result<usize, String> {
    if !project_root.is_dir() {
        return Err(format!("Project folder is unavailable: {}", project_root.display()));
    }
    let entries = fs::read_dir(project_root).map_err(|error| error.to_string())?;
    let mut migrated_count = 0;
    for entry in entries {
        let entry = entry.map_err(|error| error.to_string())?;
        let client_path = entry.path();
        if !client_path.is_dir() || !client_path.join("04_FINAL").is_dir() {
            continue;
        }
        let status = scan_export_status(&client_path);
        let (Some(source_filename), Some(final_filename)) =
            (status.latest_filename, status.final_filename)
        else {
            continue;
        };
        if status.issue.is_some() || status.final_current {
            continue;
        }
        let final_dir = client_path.join("04_FINAL");
        let final_path = final_dir.join(&final_filename);
        let source_path = client_path.join("03_EXPORTS").join(
            status.versions.iter()
                .find(|version| version.filename == source_filename)
                .map(|version| version.relative_path.as_str())
                .unwrap_or(&source_filename),
        );
        let Ok(source) = video_fingerprint(&source_path) else { continue };
        let Ok(published) = video_fingerprint(&final_path) else { continue };
        let record = FinalPromotionRecord {
            source_filename,
            version: status.latest_version.unwrap_or(1),
            final_filename,
            source,
            published,
            published_at: fs::metadata(&final_path)
                .and_then(|metadata| metadata.created().or_else(|_| metadata.modified()))
                .ok()
                .map(|time| chrono::DateTime::<chrono::Utc>::from(time).to_rfc3339()),
            migrated: true,
        };
        let bytes = serde_json::to_vec_pretty(&record).map_err(|error| error.to_string())?;
        let staged_record = final_dir.join(format!("{FINAL_PROMOTION_RECORD}.migration.part"));
        fs::write(&staged_record, bytes).map_err(|error| error.to_string())?;
        let record_path = final_dir.join(FINAL_PROMOTION_RECORD);
        if record_path.exists() {
            fs::remove_file(&record_path).map_err(|error| error.to_string())?;
        }
        if let Err(error) = fs::rename(&staged_record, &record_path) {
            let _ = fs::remove_file(staged_record);
            return Err(format!("Unable to write published status for {}: {error}", client_path.display()));
        }
        migrated_count += 1;
    }
    Ok(migrated_count)
}

fn ensure_dir(path: &Path) -> Result<(), io::Error> {
    if !path.exists() {
        fs::create_dir_all(path)?;
    }
    Ok(())
}

fn ensure_client_destination_dir(client_root: &Path, destination: &Path) -> Result<(), String> {
    let canonical_client = client_root
        .canonicalize()
        .map_err(|error| format!("Client folder is unavailable: {error}"))?;
    let relative = destination
        .strip_prefix(client_root)
        .map_err(|_| "Destination is outside the client folder".to_string())?;
    let mut cursor = client_root.to_path_buf();
    for component in relative.components() {
        let Component::Normal(name) = component else {
            return Err("Destination contains an unsafe path component".into());
        };
        cursor.push(name);
        match fs::symlink_metadata(&cursor) {
            Ok(metadata) => {
                if is_link_or_reparse(&metadata) {
                    return Err(format!("Destination contains a link; no files were sorted: {}", cursor.display()));
                }
                if !metadata.is_dir() {
                    return Err(format!("Destination is not a folder: {}", cursor.display()));
                }
                let canonical = cursor.canonicalize().map_err(|error| error.to_string())?;
                if !canonical.starts_with(&canonical_client) {
                    return Err("Destination resolves outside the client folder".into());
                }
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                fs::create_dir(&cursor).map_err(|error| format!("Could not create destination folder: {error}"))?;
                let metadata = fs::symlink_metadata(&cursor).map_err(|error| error.to_string())?;
                let canonical = cursor.canonicalize().map_err(|error| error.to_string())?;
                if is_link_or_reparse(&metadata) || !metadata.is_dir() || !canonical.starts_with(&canonical_client) {
                    return Err("Destination changed while it was being prepared; no files were sorted".into());
                }
            }
            Err(error) => return Err(format!("Could not inspect destination folder: {error}")),
        }
    }
    Ok(())
}

fn is_link_or_reparse(metadata: &fs::Metadata) -> bool {
    if metadata.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        return metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0;
    }
    #[cfg(not(windows))]
    false
}

fn season_client_folder(path: &Path, upper_name: &str, suffixes: Option<&[String]>) -> bool {
    if path.join(".pepper-client.json").is_file() {
        return true;
    }
    let list = suffixes.unwrap_or(&[]);
    if list.is_empty() {
        return upper_name.ends_with("_MARIYAMEETS") || upper_name.ends_with("_HUDDLE");
    }
    list.iter().any(|suffix| upper_name.ends_with(&format!("_{suffix}")))
}

fn client_project_filename(client_name: &str) -> String {
    client_project_filename_with_suffixes(client_name, &CLIENT_TYPES)
}

fn client_project_filename_with_suffixes(client_name: &str, suffixes: &[&str]) -> String {
    let parts: Vec<&str> = client_name
        .split('_')
        .filter(|part| !part.is_empty())
        .collect();
    let last = parts.last().copied().unwrap_or("");
    let matched = suffixes.iter().any(|suffix| suffix.eq_ignore_ascii_case(last));
    let base_parts = if matched && parts.len() > 1 {
        &parts[..parts.len() - 1]
    } else {
        &parts[..]
    };
    let stem = if base_parts.is_empty() {
        client_name.trim()
    } else {
        &base_parts.join("_")
    };
    format!("{stem}.prproj")
}

fn remove_file_with_retry(path: &Path) -> Result<(), io::Error> {
    let mut last_err: Option<io::Error> = None;
    for _ in 0..3 {
        match fs::remove_file(path) {
            Ok(_) => return Ok(()),
            Err(err) => {
                if err.kind() == io::ErrorKind::PermissionDenied {
                    if let Ok(mut perms) = fs::metadata(path).map(|m| m.permissions()) {
                        perms.set_readonly(false);
                        let _ = fs::set_permissions(path, perms);
                    }
                }
                last_err = Some(err);
                std::thread::sleep(Duration::from_millis(150));
            }
        }
    }
    Err(last_err.unwrap_or_else(|| io::Error::new(io::ErrorKind::Other, "Failed to remove file")))
}

fn unique_destination_path(
    dest_dir: &Path,
    file_name: &str,
    reserved: &mut HashSet<String>,
) -> PathBuf {
    let mut candidate = file_name.to_string();
    let mut counter = 2;

    let (stem, ext) = match Path::new(file_name).extension().and_then(|e| e.to_str()) {
        Some(ext) => (
            Path::new(file_name)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or(file_name)
                .to_string(),
            Some(ext.to_string()),
        ),
        None => (file_name.to_string(), None),
    };

    loop {
        let candidate_path = dest_dir.join(&candidate);
        if !candidate_path.exists() && !reserved.contains(&candidate) {
            reserved.insert(candidate.clone());
            return candidate_path;
        }

        candidate = match &ext {
            Some(ext) => format!("{}__{}.{}", stem, counter, ext),
            None => format!("{}__{}", stem, counter),
        };
        counter += 1;
    }
}

fn list_files(paths: &[String]) -> Vec<PathBuf> {
    let mut files = Vec::new();
    let mut seen = HashSet::new();
    for path_str in paths {
        let path = PathBuf::from(path_str);
        if path.is_dir() {
            for entry in WalkDir::new(&path)
                .into_iter()
                .filter_map(|entry| entry.ok())
                .filter(|entry| entry.file_type().is_file())
            {
                let file_path = entry.path().to_path_buf();
                let key = fs::canonicalize(&file_path).unwrap_or_else(|_| file_path.clone());
                if seen.insert(key.clone()) {
                    files.push(key);
                }
            }
        } else if path.is_file() {
            let key = fs::canonicalize(&path).unwrap_or_else(|_| path.clone());
            if seen.insert(key.clone()) {
                files.push(key);
            }
        }
    }
    files
}

fn write_log_header(path: &Path) -> Result<(), io::Error> {
    if !path.exists() {
        fs::write(
            path,
            "timestamp,username,mode,client,operation,source_path,dest_path,result,error_message\n",
        )?;
    }
    Ok(())
}

fn csv_escape(value: &str) -> String {
    let escaped = value.replace('"', "\"\"");
    format!("\"{}\"", escaped)
}

fn append_log(path: &Path, entries: &[SortEntry]) -> Result<(), io::Error> {
    let mut lines = String::new();
    for entry in entries {
        let line = format!(
            "{},{},{},{},{},{},{},{},{}\n",
            csv_escape(&entry.timestamp),
            csv_escape(&entry.username),
            csv_escape(&entry.mode),
            csv_escape(&entry.client),
            csv_escape(&entry.operation),
            csv_escape(&entry.source_path),
            csv_escape(&entry.dest_path),
            csv_escape(&entry.result),
            csv_escape(&entry.error_message),
        );
        lines.push_str(&line);
    }
    fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .and_then(|mut file| {
            use std::io::Write;
            file.write_all(lines.as_bytes())
        })
}

fn prune_logs(log_dir: &Path, max_days: i64, max_files: usize) -> Result<(), io::Error> {
    if !log_dir.exists() {
        return Ok(());
    }
    let mut entries = Vec::new();
    for entry in fs::read_dir(log_dir)? {
        let entry = entry?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let name = match path.file_name().and_then(|n| n.to_str()) {
            Some(name) => name,
            None => continue,
        };
        if !name.starts_with("sort_log_") || !name.ends_with(".csv") {
            continue;
        }
        let metadata = match entry.metadata() {
            Ok(meta) => meta,
            Err(_) => continue,
        };
        entries.push((path, metadata));
    }

    let cutoff = chrono::Local::now() - chrono::Duration::days(max_days);
    for (path, meta) in &entries {
        if let Ok(modified) = meta.modified() {
            let modified: chrono::DateTime<chrono::Local> = modified.into();
            if modified < cutoff {
                let _ = fs::remove_file(path);
            }
        }
    }

    let mut remaining: Vec<_> = entries
        .into_iter()
        .filter(|(path, _)| path.exists())
        .collect();
    remaining.sort_by_key(|(_, meta)| meta.modified().ok());
    if remaining.len() > max_files {
        let remove_count = remaining.len() - max_files;
        for (path, _) in remaining.into_iter().take(remove_count) {
            let _ = fs::remove_file(path);
        }
    }
    Ok(())
}

fn username() -> String {
    whoami::username()
}

#[tauri::command]
async fn workspace_discover(root: String) -> Result<workspace::WorkspaceDiscovery, String> {
    tauri::async_runtime::spawn_blocking(move || workspace::discover(&root))
        .await.map_err(|error| error.to_string())
}

#[tauri::command]
fn default_workspace_root() -> String {
    site_defaults::workspace_root()
}

#[tauri::command]
async fn workspace_starter(root: String, display_name: String, project_show_names: Vec<String>, pack_id: Option<String>) -> Result<workspace::WorkspaceConfig, String>{
    crate::background::run(move || workspace_starter_sync(root, display_name, project_show_names, pack_id)).await?
}

fn workspace_starter_sync(root: String, display_name: String, project_show_names: Vec<String>, pack_id: Option<String>) -> Result<workspace::WorkspaceConfig, String>{
    let path = PathBuf::from(&root).canonicalize().map_err(|error| format!("Workspace root is unavailable: {error}"))?;
    let projects = workspace::projects_from_filesystem(&path)?;
    workspace::starter_from_pack(&root, projects, project_show_names, display_name, pack_id.as_deref().unwrap_or("huddle"))
}

#[tauri::command]
fn workspace_packs() -> Vec<workspace::WorkspacePackSummary> {
    workspace::pack_summaries()
}

#[tauri::command]
async fn workspace_register_project(root: String, project_path: String, name: String) -> Result<workspace::WorkspaceConfig, String>{
    crate::background::run(move || workspace_register_project_sync(root, project_path, name)).await?
}

fn workspace_register_project_sync(root: String, project_path: String, name: String) -> Result<workspace::WorkspaceConfig, String>{
    workspace::register_project(&root, &project_path, &name)
}

#[tauri::command]
async fn workspace_save(root: String, draft: workspace::WorkspaceConfig, expected_revision: Option<u64>, expected_hash: Option<String>) -> Result<workspace::WorkspaceConfig, String>{
    crate::background::run(move || workspace_save_sync(root, draft, expected_revision, expected_hash)).await?
}

fn workspace_save_sync(root: String, draft: workspace::WorkspaceConfig, expected_revision: Option<u64>, expected_hash: Option<String>) -> Result<workspace::WorkspaceConfig, String>{
    workspace::save(&root, draft, expected_revision, expected_hash.as_deref())
}

#[tauri::command]
async fn workspace_history(root: String) -> Result<Vec<workspace::WorkspaceHistoryEntry>, String>{
    crate::background::run(move || workspace_history_sync(root)).await?
}

fn workspace_history_sync(root: String) -> Result<Vec<workspace::WorkspaceHistoryEntry>, String>{
    workspace::history(&root)
}

#[tauri::command]
async fn workspace_read_recovery(root: String, file_name: String) -> Result<workspace::WorkspaceConfig, String>{
    crate::background::run(move || workspace_read_recovery_sync(root, file_name)).await?
}

fn workspace_read_recovery_sync(root: String, file_name: String) -> Result<workspace::WorkspaceConfig, String>{
    workspace::snapshot(&root, &file_name)
}

#[tauri::command]
async fn workspace_import_read(path: String) -> Result<workspace::WorkspaceConfig, String>{
    crate::background::run(move || workspace_import_read_sync(path)).await?
}

fn workspace_import_read_sync(path: String) -> Result<workspace::WorkspaceConfig, String>{
    let config: workspace::WorkspaceConfig = serde_json::from_slice(&fs::read(&path).map_err(|error| format!("Could not read import file: {error}"))?)
        .map_err(|error| format!("Import file is not valid workspace configuration: {error}"))?;
    workspace::validate(&config)?;
    let mut config = config;
    workspace::infer_config(&mut config);
    Ok(config)
}

#[tauri::command]
async fn workspace_export(root: String, path: String) -> Result<(), String> {
    crate::background::run(move || workspace_export_sync(root, path)).await?
}

fn workspace_export_sync(root: String, path: String) -> Result<(), String>{
    let discovery = workspace::discover(&root);
    if discovery.status != "valid" { return Err(discovery.message.unwrap_or_else(|| "No valid saved workspace settings to export".into())); }
    let config = discovery.config.ok_or_else(|| "No valid saved workspace settings to export".to_string())?;
    let bytes = serde_json::to_vec_pretty(&config).map_err(|error| error.to_string())?;
    let mut file = fs::OpenOptions::new().write(true).create_new(true).open(&path)
        .map_err(|error| format!("Could not create export file: {error}"))?;
    file.write_all(&bytes).and_then(|_| file.sync_all()).map_err(|error| format!("Could not write export file: {error}"))
}

#[tauri::command]
async fn workspace_restore(root: String, file_name: String, expected_revision: u64, expected_hash: String) -> Result<workspace::WorkspaceConfig, String>{
    crate::background::run(move || workspace_restore_sync(root, file_name, expected_revision, expected_hash)).await?
}

fn workspace_restore_sync(root: String, file_name: String, expected_revision: u64, expected_hash: String) -> Result<workspace::WorkspaceConfig, String>{
    let current = workspace::discover(&root);
    let current_config = current.config.ok_or_else(|| current.message.unwrap_or_else(|| "Workspace settings are unavailable".into()))?;
    if current_config.revision != expected_revision || current_config.content_hash != expected_hash {
        return Err("Workspace settings changed after recovery review. Refresh the review before restoring.".into());
    }
    let mut restored = workspace::snapshot(&root, &file_name)?;
    restored.workspace_id = current_config.workspace_id;
    workspace::save(&root, restored, Some(expected_revision), Some(&expected_hash))
}

#[tauri::command]
fn append_debug_log(message: String) -> Result<(), String> {
    let path = std::env::temp_dir().join("project-sorter-drag.log");
    let mut file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .map_err(|e| e.to_string())?;
    use std::io::Write;
    writeln!(file, "{}", message).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn clear_debug_log() -> Result<(), String> {
    let path = std::env::temp_dir().join("project-sorter-drag.log");
    if path.exists() {
        fs::remove_file(&path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn changed_notes_client(event: &Event) -> Option<&str> {
    if matches!(event.kind, notify::EventKind::Access(_)) { return None; }
    // A replace can report both the temporary and final names. The file
    // may already be gone when processing a deletion.
    event.paths.iter().find_map(|path| {
        if !path.file_name()?.eq_ignore_ascii_case(client_files::EDIT_NOTES_FILE) { return None; }
        path.parent()?.file_name()?.to_str()
    })
}

fn affected_clients(event: &Event, root: &Path) -> (bool, HashSet<String>) {
    let mut all_clients = false;
    let mut clients = HashSet::new();
    for event_path in &event.paths {
        let path = if event_path.starts_with(root) {
            event_path.clone()
        } else if let Ok(canonical) = event_path.canonicalize() {
            canonical
        } else {
            continue;
        };
        let Ok(relative) = path.strip_prefix(root) else {
            continue;
        };
        if relative.as_os_str().is_empty() {
            all_clients = true;
            clients.clear();
            break;
        }
        let components: Vec<String> = relative.components()
            .map(|component| component.as_os_str().to_string_lossy().to_string())
            .collect();
        if components.is_empty() {
            continue;
        }
        let is_mariya_meets = workspace::season_support_available(root).unwrap_or(false);
        let season_path = is_mariya_meets && components[0].to_ascii_uppercase().starts_with("SEASON ");
        let client_index = if season_path { 1 } else { 0 };
        if components.len() <= client_index { all_clients = true; clients.clear(); break; }
        let client_name = components[client_index].clone();
        if client_name == "_logs" {
            continue;
        }
        if components.len() <= client_index + 1 {
            clients.insert(client_name);
            continue;
        }
        let section = &components[client_index + 1];
        let template_relative = components.iter().skip(client_index + 1).cloned().collect::<Vec<_>>().join("/");
        let template_path_changed = TEMPLATE_DIRS
            .iter()
            .any(|template| template.eq_ignore_ascii_case(&template_relative));
        if template_path_changed
            || (section.eq_ignore_ascii_case("02_EDIT") && client_files::project_file(&path))
            || (section.eq_ignore_ascii_case("01_MEDIA") && crate::media_browser::media_kind(&path).is_some())
            || section.eq_ignore_ascii_case("03_EXPORTS")
            || section.eq_ignore_ascii_case("04_FINAL")
            || section.eq_ignore_ascii_case(".pepper-client.json")
        {
            clients.insert(client_name);
        }
    }
    (all_clients, clients)
}

fn modified_ms(path: &Path) -> Option<u64> {
    let time = fs::metadata(path).ok()?.modified().ok()?;
    Some(time.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64)
}

// Older manifests with a pin have an ambiguous mtime. Never attribute it to an edit.
fn client_details_ms(metadata: &serde_json::Value, path: &Path) -> Option<u64> {
    if let Some(saved) = metadata.get("details_updated_ms") {
        return saved.as_u64();
    }
    if metadata.get("pinned").is_some() { return None; }
    modified_ms(path)
}

fn scan_client_folders(name: &str, path: &Path) -> ClientInfo {
    let metadata = fs::read(path.join(".pepper-client.json")).ok()
        .and_then(|data| serde_json::from_slice::<serde_json::Value>(&data).ok());
    let video_number = metadata.as_ref().and_then(|v| v.get("video_number")).and_then(|v| v.as_u64()).and_then(|n|u32::try_from(n).ok());
    let identity = metadata.as_ref().and_then(|v| v.get("identity")).and_then(|v| serde_json::from_value::<ClientIdentity>(v.clone()).ok()).filter(|v| v.validate().is_ok());
    let client_type = metadata.as_ref().and_then(|v|v.get("client_type")).and_then(|v|v.as_str()).map(str::to_owned);
    let huddle_template = metadata.as_ref().and_then(|v|v.get("huddle_template")).and_then(|v|v.as_str()).map(str::to_owned);
    let sponsored = metadata.as_ref().and_then(|value| value.get("sponsored")).and_then(|value| value.as_bool())
        .unwrap_or_else(|| name.to_ascii_uppercase().split('_').any(|token| token == "SPONSORED"));
    let pinned = metadata.as_ref().and_then(|value| value.get("pinned")).and_then(|value| value.as_bool()).unwrap_or(false);
    let season = path.parent()
        .and_then(|parent| parent.file_name())
        .and_then(|value| value.to_str())
        .filter(|value| value.to_ascii_uppercase().starts_with("SEASON "))
        .map(str::to_string);
    if name.starts_with("XX") {
        return ClientInfo {
            video_number,
            identity: identity.clone(),
            name: name.to_string(),
            path: path.to_string_lossy().to_string(),
            client_type,
            huddle_template,
            sponsored,
            pinned,
            season,
            status: "Not a client".to_string(),
            missing: Vec::new(),
            export_status: ExportStatus::default(),
        };
    }

    let mut child_dirs = HashSet::new();
    if let Ok(entries) = fs::read_dir(path) {
        for entry in entries.flatten() {
            let entry_path = entry.path();
            if entry_path.is_dir() {
                if let Some(name) = entry_path.file_name().and_then(|n| n.to_str()) {
                    child_dirs.insert(name.to_string());
                }
            }
        }
    }

    let mut subdir_cache: HashMap<String, HashSet<String>> = HashMap::new();
    let mut missing = Vec::new();
    for dir in TEMPLATE_DIRS.iter() {
        if let Some((parent, child)) = dir.split_once('/') {
            if !child_dirs.contains(parent) {
                missing.push(dir.to_string());
                continue;
            }
            let subdirs = subdir_cache.entry(parent.to_string()).or_insert_with(|| {
                let mut set = HashSet::new();
                let parent_path = path.join(parent);
                if let Ok(entries) = fs::read_dir(parent_path) {
                    for entry in entries.flatten() {
                        let entry_path = entry.path();
                        if entry_path.is_dir() {
                            if let Some(name) = entry_path.file_name().and_then(|n| n.to_str()) {
                                set.insert(name.to_string());
                            }
                        }
                    }
                }
                set
            });
            if !subdirs.contains(child) && !OPTIONAL_LEGACY_DIRS.contains(&child) {
                missing.push(dir.to_string());
            }
        } else if !child_dirs.contains(*dir) {
            missing.push(dir.to_string());
        }
    }

    let has_all_required = REQUIRED_DIRS.iter().all(|dir| child_dirs.contains(*dir));
    // CLIPS is a repairable optional folder on older client trees.
    missing.retain(|folder| folder != "03_EXPORTS/CLIPS");
    let status = if has_all_required && missing.is_empty() {
        "OK"
    } else {
        "Missing folders"
    };

    ClientInfo {
        video_number,
        identity,
        name: name.to_string(),
        path: path.to_string_lossy().to_string(),
        client_type,
        huddle_template,
        sponsored,
        pinned,
        season,
        status: status.to_string(),
        missing,
        export_status: ExportStatus {
            details_ms: metadata.as_ref().and_then(|m| client_details_ms(m, &path.join(".pepper-client.json"))),
            ..ExportStatus::default()
        },
    }
}

#[tauri::command]
async fn scan_project_root(
    app_handle: tauri::AppHandle,
    project_root: String,
    scan_id: u64,
    replace_existing: bool,
    client_names: Option<Vec<String>>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(&project_root);
        crate::local_approval::kick_project(root.clone());
        let partial = client_names.is_some();
        let requested_names: HashSet<String> =
            client_names.unwrap_or_default().into_iter().collect();
        let is_mariya_meets = workspace::season_support_available(&root).unwrap_or(false);
        let config_suffixes = workspace::load_for_project(&root)
            .ok()
            .flatten()
            .map(|config| workspace::configured_suffixes(&config));
        let mut client_paths = Vec::new();
        let mut removed_names = Vec::new();
        if partial {
            for name in &requested_names {
                if name == ".pepper" || name == "_logs" || name == "_INGEST" || Path::new(name).components().count() != 1 {
                    continue;
                }
                let direct_path = root.join(name);
                if direct_path.is_dir() {
                    client_paths.push((name.clone(), direct_path));
                    continue;
                }
                let mut found = false;
                if is_mariya_meets {
                  if let Ok(entries) = fs::read_dir(&root) {
                    for season_entry in entries.flatten() {
                        let season_path = season_entry.path();
                        let is_season = season_path.file_name().and_then(|value| value.to_str())
                            .map(|value| value.to_ascii_uppercase().starts_with("SEASON ")).unwrap_or(false);
                        let path = season_path.join(name);
                        if is_season && path.is_dir() {
                            client_paths.push((name.clone(), path));
                            found = true;
                        }
                    }
                  }
                }
                if !found { removed_names.push(name.clone()); }
            }
        } else {
            let entries = fs::read_dir(&root).map_err(|e| e.to_string())?;
            let mut season_paths = Vec::new();
            for entry in entries.flatten() {
                let path = entry.path();
                if !entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false) {
                    continue;
                }
                let name = match path.file_name().and_then(|n| n.to_str()) {
                    Some(name) => name.to_string(),
                    None => continue,
                };
                if name == ".pepper" || name == "_logs" || name == "_INGEST" {
                    continue;
                }
                let is_season = is_mariya_meets && name.to_ascii_uppercase().starts_with("SEASON ");
                if is_season {
                    season_paths.push((name, path));
                    continue;
                }
                client_paths.push((name, path));
            }
            if is_mariya_meets {
                season_paths.sort_by(|left, right| season_number(&right.0).cmp(&season_number(&left.0)).then_with(|| right.0.cmp(&left.0)));
                for (_, season_path) in season_paths {
                    let season_entries = fs::read_dir(&season_path).map_err(|error| error.to_string())?;
                    for season_entry in season_entries.flatten() {
                        let path = season_entry.path();
                        if !season_entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false) { continue; }
                        let Some(name) = path.file_name().and_then(|value| value.to_str()) else { continue };
                        let upper_name = name.to_ascii_uppercase();
                        if name.starts_with("XX")
                            || !season_client_folder(&path, &upper_name, config_suffixes.as_deref()) {
                            continue;
                        }
                        client_paths.push((name.to_string(), path));
                    }
                }
            }
        }
        client_paths.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));
        removed_names.sort();
        let total = client_paths.len();
        let mut clients = Vec::with_capacity(total);

        // Send the first client rows before checking the rest of the project.
        // Export inspection runs in a second pass and arrives in separate batches.
        for path_chunk in client_paths.chunks(5) {
            let batch: Vec<ClientInfo> = path_chunk
                .iter()
                .map(|(name, path)| scan_client_folders(name, path))
                .collect();
            clients.extend(batch.iter().cloned());
            let completed = clients.len();
            app_handle
                .emit(
                    "clients-scan-progress",
                    ClientScanProgress {
                        project_root: project_root.clone(),
                        scan_id,
                        phase: "clients".to_string(),
                        clients: batch.clone(),
                        export_updates: Vec::new(),
                        completed,
                        total,
                        reset: replace_existing && completed == batch.len(),
                        client_names: Vec::new(),
                        partial,
                        removed_names: Vec::new(),
                    },
                )
                .map_err(|error| error.to_string())?;
        }

        let draft_config = root.parent().and_then(|dir| fs::read(dir.join(".pepper/native-thumbnail.json")).ok())
            .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok());
        // Export status is more expensive. Inspect one client, publish that result,
        // then move on to the next client to avoid a burst of NAS activity.
        for (index, client) in clients.iter().enumerate() {
            if client.status != "Not a client" {
                let path = Path::new(&client.path);
                let mut export_status = scan_export_status(path);
                (export_status.edit_ms, export_status.import_ms, export_status.project_added_ms) =
                    client_files::production_activity(path);
                export_status.draft_ms = draft_config.as_ref().and_then(|config| config.get("id"))
                    .and_then(|id| thumbnail::draft_saved_ms(path, id));
                export_status.details_ms = client.export_status.details_ms
                    .max(modified_ms(&path.join(client_files::EDIT_NOTES_FILE)));
                let update = ClientExportStatusUpdate {
                    name: client.name.clone(),
                    export_status,
                };
                app_handle
                    .emit(
                        "clients-scan-progress",
                        ClientScanProgress {
                            project_root: project_root.clone(),
                            scan_id,
                            phase: "exports".to_string(),
                            clients: Vec::new(),
                            export_updates: vec![update],
                            completed: index + 1,
                            total,
                            reset: false,
                            client_names: Vec::new(),
                            partial,
                            removed_names: Vec::new(),
                        },
                    )
                    .map_err(|error| error.to_string())?;
            }
        }

        app_handle
            .emit(
                "clients-scan-progress",
                ClientScanProgress {
                    project_root,
                    scan_id,
                    phase: "complete".to_string(),
                    clients: Vec::new(),
                    export_updates: Vec::new(),
                    completed: total,
                    total,
                    reset: replace_existing && clients.is_empty() && !partial,
                    client_names: clients.iter().map(|client| client.name.clone()).collect(),
                    partial,
                    removed_names,
                },
            )
            .map_err(|error| error.to_string())?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn season_number(name: &str) -> u32 {
    name.get(6..).and_then(|value| value.trim().parse().ok()).unwrap_or(0)
}

fn mariya_meets_seasons(root: &Path) -> Result<Vec<String>, String> {
    let mut seasons = Vec::new();
    for entry in fs::read_dir(root).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        if entry.file_type().map_err(|error| error.to_string())?.is_dir()
            && name.to_ascii_uppercase().starts_with("SEASON ") && season_number(&name) > 0 {
            seasons.push(name);
        }
    }
    seasons.sort_by(|left, right| season_number(right).cmp(&season_number(left)).then_with(|| right.cmp(left)));
    Ok(seasons)
}

#[tauri::command]
async fn list_mariya_meets_seasons(project_root: String) -> Result<Vec<String>, String>{
    crate::background::run(move || list_mariya_meets_seasons_sync(project_root)).await?
}

fn list_mariya_meets_seasons_sync(project_root: String) -> Result<Vec<String>, String>{
    let root = PathBuf::from(project_root);
    if !workspace::season_support_available(&root)? { return Err("Season support is not enabled for this project profile".to_string()); }
    mariya_meets_seasons(&root)
}

#[tauri::command]
async fn create_mariya_meets_season(project_root: String) -> Result<String, String>{
    crate::background::run(move || create_mariya_meets_season_sync(project_root)).await?
}

fn create_mariya_meets_season_sync(project_root: String) -> Result<String, String>{
    let root = PathBuf::from(project_root);
    if !workspace::season_support_available(&root)? { return Err("Season support is not enabled for this project profile".to_string()); }
    let mut highest = 0;
    for entry in fs::read_dir(&root).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        if entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false)
            && name.to_ascii_uppercase().starts_with("SEASON ") {
            highest = highest.max(season_number(&name));
        }
    }
    let name = format!("SEASON {}", highest + 1);
    fs::create_dir(root.join(&name)).map_err(|error| error.to_string())?;
    Ok(name)
}

#[tauri::command]
async fn scan_approval_progress(
    project_root: String,
    client_names: Vec<String>,
) -> Result<Vec<ApprovalProgressStatus>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(project_root);
        if !root.is_dir() {
            return Err("Project root is not a directory".to_string());
        }
        crate::local_approval::kick_project(root.clone());
        let season_names = if workspace::season_support_available(&root).unwrap_or(false) {
            mariya_meets_seasons(&root).unwrap_or_default()
        } else {
            Vec::new()
        };
        let mut progress = Vec::new();
        for name in client_names {
            if name == "_logs" || name == "." || name == ".." || Path::new(&name).components().count() != 1 {
                continue;
            }
            let direct_path = root.join(&name);
            let client_path = if direct_path.is_dir() {
                Some(direct_path)
            } else {
                season_names.iter()
                    .map(|season| root.join(season).join(&name))
                    .find(|path| path.is_dir())
            };
            let Some(client_path) = client_path else { continue };
            if let Some(status) = approval_progress_for_client(&name, &client_path) {
                progress.push(status);
            }
        }
        Ok(progress)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn list_project_roots(workspace_root: String) -> Result<Vec<ProjectRootOption>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = Path::new(&workspace_root);
        let entries = fs::read_dir(root).map_err(|error| {
            format!("Unable to read project list at {}: {error}", root.display())
        })?;
        let mut projects = Vec::new();
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let Some(name) = path.file_name().and_then(|value| value.to_str()) else {
                continue;
            };
            if !workspace::workspace_project_already_added(root, &path, name) {
                continue;
            }
            projects.push(project_root_option(&path, name));
        }
        projects.sort_by(|left, right| {
            left.number
                .cmp(&right.number)
                .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
        });
        Ok(projects)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn project_show_catalog_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|error| error.to_string())?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let path = dir.join("project-shows.json");
    if !path.exists() {
        fs::write(&path, include_bytes!("../project-shows.json")).map_err(|error| error.to_string())?;
    }
    Ok(path)
}

#[tauri::command]
fn get_project_show_catalog(app: tauri::AppHandle) -> Result<ProjectShowCatalog, String> {
    let path = project_show_catalog_path(&app)?;
    let data = fs::read(&path).map_err(|error| error.to_string())?;
    #[derive(Serialize, Deserialize)]
    struct CatalogFile { shows: Vec<ProjectShow> }
    let mut catalog: CatalogFile = serde_json::from_slice(&data)
        .map_err(|error| format!("Could not read {}: {error}", path.display()))?;
    let bundled: CatalogFile = serde_json::from_slice(include_bytes!("../project-shows.json"))
        .map_err(|error| format!("Could not read bundled project show list: {error}"))?;
    if catalog.shows.is_empty() || catalog.shows.iter().any(|show| show.name.trim().is_empty()) {
        return Err(format!("{} must contain at least one named show", path.display()));
    }
    let original_shows = catalog.shows.clone();
    catalog.shows.retain(|show| !show.name.trim().eq_ignore_ascii_case("SBC Lisbon"));
    for bundled_show in bundled.shows {
        if !catalog.shows.iter().any(|show| show.name.trim().eq_ignore_ascii_case(bundled_show.name.trim())) {
            catalog.shows.push(bundled_show);
        }
    }
    catalog.shows.sort_by(|left, right| left.name.to_lowercase().cmp(&right.name.to_lowercase()));
    if catalog.shows != original_shows {
        fs::write(&path, serde_json::to_vec_pretty(&catalog).map_err(|error| error.to_string())?)
            .map_err(|error| format!("Could not update {}: {error}", path.display()))?;
    }
    if catalog.shows.is_empty() {
        return Err(format!("{} must contain at least one named show", path.display()));
    }
    Ok(ProjectShowCatalog { path: path.to_string_lossy().to_string(), shows: catalog.shows })
}

#[tauri::command]
async fn list_addable_workspace_projects(workspace_root: String) -> Result<Vec<AddableWorkspaceProject>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let folders = workspace::addable_workspace_project_dirs(Path::new(&workspace_root))?;
        Ok(folders
            .into_iter()
            .map(|(name, path)| AddableWorkspaceProject {
                name,
                path: path.to_string_lossy().to_string(),
            })
            .collect())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn add_workspace_project(workspace_root: String, project_path: String) -> Result<AddedWorkspaceProject, String> {
    crate::background::run(move || add_workspace_project_sync(workspace_root, project_path)).await?
}

fn add_workspace_project_sync(workspace_root: String, project_path: String) -> Result<AddedWorkspaceProject, String> {
    let canonical_root = Path::new(&workspace_root)
        .canonicalize()
        .map_err(|error| format!("Workspace root is unavailable: {error}"))?;
    let canonical_project = Path::new(&project_path)
        .canonicalize()
        .map_err(|error| format!("Project folder is unavailable: {error}"))?;
    if canonical_project.parent() != Some(canonical_root.as_path()) || !canonical_project.is_dir() {
        return Err("Project must be a direct child of this workspace folder".into());
    }
    let name = canonical_project
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or("Project folder name is invalid")?
        .to_string();
    if name.eq_ignore_ascii_case(".pepper") || name.starts_with('.') || name.starts_with('_') {
        return Err("This folder cannot be added to the project picker".into());
    }
    if workspace::workspace_project_already_added(&canonical_root, &canonical_project, &name) {
        return Err("This folder is already in the workspace.".into());
    }
    workspace::mark_pepper_project(&canonical_project)?;
    let discovery = workspace::discover(&canonical_root.to_string_lossy());
    let config = if discovery.status == "valid" {
        Some(workspace::register_project(
            &canonical_root.to_string_lossy(),
            &canonical_project.to_string_lossy(),
            &name,
        )?)
    } else {
        None
    };
    Ok(AddedWorkspaceProject {
        project: project_root_option(&canonical_project, &name),
        config,
    })
}

#[tauri::command]
async fn remove_workspace_project(workspace_root: String, project_path: String) -> Result<RemovedWorkspaceProject, String> {
    crate::background::run(move || remove_workspace_project_sync(workspace_root, project_path)).await?
}

fn remove_workspace_project_sync(workspace_root: String, project_path: String) -> Result<RemovedWorkspaceProject, String> {
    let config = workspace::unregister_project(&workspace_root, &project_path)?;
    Ok(RemovedWorkspaceProject { config })
}

#[tauri::command]
async fn delete_workspace_project_folder(workspace_root: String, project_path: String) -> Result<(), String> {
    crate::background::run(move || workspace::delete_removed_workspace_project_folder(&workspace_root, &project_path)).await?
}

#[tauri::command]
async fn create_project_folder(workspace_root: String, show_name: String, year: u32) -> Result<ProjectRootOption, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let show_name = show_name.trim();
        if show_name.is_empty() || show_name.chars().any(|ch| !(ch.is_ascii_alphanumeric() || ch == ' ' || ch == '-' || ch == '_')) {
            return Err("Show names may contain letters, numbers, spaces, hyphens, and underscores".to_string());
        }
        let current_year = chrono::Local::now().year() as u32;
        if year < current_year || year > current_year + 1 {
            return Err("Choose the current year or the following year".to_string());
        }
        let production = Path::new(&workspace_root);
        let entries = fs::read_dir(production).map_err(|error| format!("Unable to read production folder: {error}"))?;
        let mut next_number = 1u32;
        for entry in entries.flatten().filter(|entry| entry.path().is_dir()) {
            if let Some(name) = entry.file_name().to_str() {
                if let Some((prefix, _)) = name.split_once('_') {
                    if let Ok(number) = prefix.parse::<u32>() { next_number = next_number.max(number.saturating_add(1)); }
                }
            }
        }
        loop {
            let name = format!("{next_number:02}_{show_name} {year}");
            let path = production.join(&name);
            match fs::create_dir(&path) {
                Ok(()) => {
                    workspace::mark_pepper_project(&path)?;
                    return Ok(project_root_option(&path, &name));
                }
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => next_number = next_number.saturating_add(1),
                Err(error) => return Err(format!("Could not create project folder: {error}")),
            }
        }
    }).await.map_err(|error| error.to_string())?
}

#[derive(Serialize, Clone)]
struct PublishProgress { client_path: String, stage: String, completed: u64, total: u64 }

#[tauri::command]
async fn promote_latest_export(
    app: tauri::AppHandle,
    client_path: String,
    expected_filename: String,
    selected_clips: Vec<ClipSelection>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let client = Path::new(&client_path);
        validate_clip_selections(client, &selected_clips)?;
        let current = scan_export_status(client);
        let main_result = if current.final_current && current.latest_filename.as_deref() == Some(expected_filename.as_str()) {
            let _ = app.emit("publish-progress", PublishProgress { client_path: client_path.clone(), stage: "main".into(), completed: 1, total: 1 });
            "Main video is already current".to_string()
        } else {
            promote_latest_export_for_client_with_progress(client, Some(&expected_filename), |completed, total| {
                let _ = app.emit("publish-progress", PublishProgress { client_path: client_path.clone(), stage: "main".into(), completed, total });
            })?
        };
        if selected_clips.is_empty() { return Ok(main_result); }
        match publish_client_clips_sync_with_progress(client, &selected_clips, |completed, total| {
            let _ = app.emit("publish-progress", PublishProgress { client_path: client_path.clone(), stage: "clips".into(), completed, total });
        }) {
            Ok(clips_result) => Ok(format!("{main_result}. {clips_result}")),
            Err(error) => Err(format!("Main video published successfully, but clip publishing needs attention: {error}")),
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

#[derive(Debug, Serialize, Clone)]
struct ClipInfo {
    name: String,
    path: String,
    size: u64,
    modified_ms: u128,
    sha256: String,
    published: bool,
    current: bool,
}

#[derive(Debug, Deserialize, Clone)]
struct ClipSelection { name: String, size: u64, modified_ms: u128, sha256: String }

type ClipHashCacheKey=(PathBuf,VideoFingerprint);
static CLIP_HASH_CACHE:OnceLock<Mutex<HashMap<ClipHashCacheKey,String>>>=OnceLock::new();
fn cached_clip_sha256(path:&Path)->io::Result<String>{
    let fingerprint=video_fingerprint(path)?;let key=(path.to_path_buf(),fingerprint);
    let cache=CLIP_HASH_CACHE.get_or_init(||Mutex::new(HashMap::new()));
    if let Some(value)=cache.lock().ok().and_then(|cache|cache.get(&key).cloned()){return Ok(value);}
    let digest=sha256_file(path)?;
    if video_fingerprint(path)?!=key.1{return Err(io::Error::new(io::ErrorKind::InvalidData,"Clip changed while its identity was being checked"));}
    if let Ok(mut cache)=cache.lock(){if cache.len()>=512{cache.clear();}cache.insert(key,digest.clone());}
    Ok(digest)
}

#[tauri::command]
async fn list_client_clips(client_path: String) -> Result<Vec<ClipInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || list_client_clips_sync(Path::new(&client_path)))
        .await.map_err(|error| error.to_string())?
}

fn list_client_clips_sync(client: &Path) -> Result<Vec<ClipInfo>, String> {
    let clips_dir = client.join("03_EXPORTS/CLIPS");
    let entries = fs::read_dir(&clips_dir).map_err(|error| if error.kind()==io::ErrorKind::NotFound { format!("Clips folder unavailable: {}",clips_dir.display()) } else { format!("Clips scan failed for {}: {error}",clips_dir.display()) })?;
    let published: serde_json::Value = fs::read(client.join("04_FINAL/.pepper-clips.json")).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
    let mut clips = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|error| format!("Unable to read clips folder entry: {error}"))?;
        if !entry.file_type().map_err(|error| error.to_string())?.is_file() { continue; }
        let path = entry.path();
        let ext = path.extension().and_then(|value| value.to_str()).unwrap_or("").to_ascii_lowercase();
        if !VIDEO_EXTENSIONS.contains(&ext.as_str()) { continue; }
        let meta = fs::metadata(&path).map_err(|error| error.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        let prior = published.get(&name);
        let digest = cached_clip_sha256(&path).map_err(|error| error.to_string())?;
        let final_clip = client.join("04_FINAL/CLIPS").join(&name);
        let final_digest=final_clip.is_file().then(||cached_clip_sha256(&final_clip).ok()).flatten();
        let current = final_digest.as_deref()==Some(digest.as_str()) && prior.and_then(|v|v.get("sha256")).and_then(|v|v.as_str()).is_none_or(|recorded|recorded==digest);
        clips.push(ClipInfo { name, path: path.to_string_lossy().to_string(), size: meta.len(), modified_ms: meta.modified().ok().and_then(|v| v.duration_since(std::time::UNIX_EPOCH).ok()).map(|v| v.as_millis()).unwrap_or(0), sha256:digest, published: prior.is_some()||current, current });
    }
    clips.sort_by(|a,b| b.modified_ms.cmp(&a.modified_ms).then_with(|| a.name.cmp(&b.name)));
    Ok(clips)
}

#[tauri::command]
async fn publish_client_clips(app: tauri::AppHandle, client_path: String, clip_selections: Vec<ClipSelection>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        publish_client_clips_sync_with_progress(Path::new(&client_path), &clip_selections, |completed, total| {
            let _ = app.emit("publish-progress", PublishProgress { client_path: client_path.clone(), stage: "clips".into(), completed, total });
        })
    }).await.map_err(|error| error.to_string())?
}

#[cfg(test)]
fn publish_client_clips_sync(client: &Path, selections: &[ClipSelection]) -> Result<String, String> {
    publish_client_clips_sync_with_progress(client, selections, |_, _| {})
}

fn publish_client_clips_sync_with_progress(
    client: &Path,
    selections: &[ClipSelection],
    mut on_progress: impl FnMut(u64, u64),
) -> Result<String, String> {
    static CLIP_PUBLISH_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    let _publish_guard = CLIP_PUBLISH_LOCK.get_or_init(|| Mutex::new(())).lock().map_err(|_| "Clip publishing lock is unavailable".to_string())?;
    let final_dir = client.join("04_FINAL");
    let record: Option<serde_json::Value> = fs::read(final_dir.join(FINAL_PROMOTION_RECORD)).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok());
    let main_name=record.as_ref().and_then(|value|value.get("final_filename")).and_then(|value|value.as_str()).map(str::to_owned).or_else(||scan_export_status(client).final_filename).ok_or_else(|| "Publish the main video before publishing clips".to_string())?;
    if !final_dir.join(main_name).is_file() { return Err("Publish the main video before publishing clips".to_string()); }
    let source_dir = client.join("03_EXPORTS/CLIPS");
    let clip_dir = final_dir.join("CLIPS");
    let mut metadata: serde_json::Value = fs::read(final_dir.join(".pepper-clips.json")).ok().and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok()).filter(serde_json::Value::is_object).unwrap_or_else(|| serde_json::json!({}));
    let mut failed = Vec::new();
    let total_bytes = selections.iter().fold(0u64, |total, selection| {
        let has_destination = clip_dir.join(&selection.name).is_file();
        total.saturating_add(selection.size.saturating_mul(if has_destination { 5 } else { 4 }))
    });
    let mut completed_bytes = 0u64;
    for selection in selections {
        let name = &selection.name;
        let safe = Path::new(name);
        if safe.file_name().and_then(|v| v.to_str()) != Some(name.as_str()) { failed.push(format!("{name}: invalid filename")); continue; }
        let source = source_dir.join(name);
        let before = match fs::metadata(&source) { Ok(v) if v.is_file() => v, _ => { failed.push(format!("{name}: source file is missing; refresh the selection and retry")); continue; } };
        let modified_ms = before.modified().ok().and_then(|v| v.duration_since(std::time::UNIX_EPOCH).ok()).map(|v| v.as_millis()).unwrap_or(0);
        if before.len() != selection.size || modified_ms != selection.modified_ms { failed.push(format!("{name}: source changed since confirmation; refresh and confirm the selection again")); continue; }
        let ext = safe.extension().and_then(|v| v.to_str()).unwrap_or("").to_ascii_lowercase();
        if !VIDEO_EXTENSIONS.contains(&ext.as_str()) { failed.push(format!("{name}: unsupported video file")); continue; }
        let destination = clip_dir.join(name);
        let has_destination = destination.is_file();
        let file_work = before.len().saturating_mul(if has_destination { 5 } else { 4 });
        let source_digest_before = match sha256_file_progress(&source, |hashed, _| {
            on_progress(completed_bytes.saturating_add(hashed), total_bytes);
        }) { Ok(value) => value, Err(error) => { failed.push(format!("{name}: unable to validate source: {error}")); continue; } };
        if source_digest_before != selection.sha256 { failed.push(format!("{name}: source content changed since confirmation; refresh and confirm the selection again")); continue; }
        let prior_digest = metadata.get(name).and_then(|v| v.get("sha256")).and_then(|v| v.as_str());
        let destination_digest = if has_destination {
            sha256_file_progress(&destination, |hashed, _| {
                on_progress(completed_bytes.saturating_add(before.len()).saturating_add(hashed), total_bytes);
            }).ok()
        } else { None };
        if destination_digest.as_deref() == Some(source_digest_before.as_str()) {
            if prior_digest != Some(source_digest_before.as_str()) { metadata[name]=serde_json::json!({"sha256":source_digest_before,"size":before.len(),"published_at":chrono::Utc::now().to_rfc3339()}); if let Err(error)=persist_clip_metadata(&final_dir,&metadata){failed.push(format!("{name}: verified destination is current but metadata repair failed: {error}"));} }
            completed_bytes = completed_bytes.saturating_add(file_work);
            on_progress(completed_bytes, total_bytes);
            continue;
        }
        let stage_dir = final_dir.join(".staging");
        if let Err(error) = fs::create_dir_all(&stage_dir) { failed.push(format!("{name}: {error}")); continue; }
        let stage = stage_dir.join(format!("clip-{}-{}.part", std::process::id(), chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()));
        let copied = copy_with_sha256_progress(&source, &stage, |copied, _| {
            on_progress(completed_bytes.saturating_add(before.len().saturating_mul(if has_destination { 2 } else { 1 })).saturating_add(copied), total_bytes);
        });
        let (size, digest) = match copied { Ok(value) => value, Err(error) => { let _ = fs::remove_file(&stage); failed.push(format!("{name}: copy failed: {error}")); continue; } };
        let after = fs::metadata(&source);
        let validation_source_digest = sha256_file_progress(&source, |hashed, _| {
            on_progress(completed_bytes.saturating_add(before.len().saturating_mul(if has_destination { 3 } else { 2 })).saturating_add(hashed), total_bytes);
        }).ok();
        let validation_stage_digest = sha256_file_progress(&stage, |hashed, _| {
            on_progress(completed_bytes.saturating_add(before.len().saturating_mul(if has_destination { 4 } else { 3 })).saturating_add(hashed), total_bytes);
        }).ok();
        let valid = after.as_ref().is_ok_and(|v| v.len() == before.len() && v.modified().ok() == before.modified().ok())
            && size == before.len() && digest == source_digest_before && validation_source_digest.as_deref() == Some(source_digest_before.as_str()) && validation_stage_digest.as_deref() == Some(digest.as_str());
        if !valid { let _ = fs::remove_file(&stage); failed.push(format!("{name}: source changed or staged copy verification failed; retry")); continue; }
        if let Err(error)=fs::File::options().read(true).write(true).open(&stage).and_then(|file|file.sync_all()) { let _=fs::remove_file(&stage); failed.push(format!("{name}: unable to flush verified copy: {error}")); continue; }
        if let Err(error) = fs::create_dir_all(&clip_dir) { let _ = fs::remove_file(&stage); failed.push(format!("{name}: cannot create FINAL/CLIPS: {error}")); continue; }
        let dest = destination;
        let mut archived_previous=None;
        if dest.exists() {
            let archive = final_dir.join("_ARCHIVE/CLIPS").join(format!("{}",chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()));
            let archived=archive.join(name);
            if let Err(error) = fs::create_dir_all(&archive).and_then(|_| fs::rename(&dest, &archived)) { let _ = fs::remove_file(&stage); failed.push(format!("{name}: unable to archive previous copy: {error}")); continue; }
            archived_previous=Some(archived);
        }
        if let Err(error) = fs::rename(&stage, &dest) { if let Some(archived)=archived_previous { let _=fs::rename(archived,&dest); } failed.push(format!("{name}: unable to activate verified copy: {error}")); continue; }
        metadata[name] = serde_json::json!({"sha256":digest,"size":size,"published_at":chrono::Utc::now().to_rfc3339()});
        if let Err(error)=persist_clip_metadata(&final_dir,&metadata) { failed.push(format!("{name}: published but metadata update failed: {error}")); }
        completed_bytes = completed_bytes.saturating_add(file_work);
        on_progress(completed_bytes, total_bytes);
    }
    if failed.is_empty() { Ok(format!("Published {} clip{}", selections.len(), if selections.len() == 1 { "" } else { "s" })) }
    else { Err(format!("Some clips were not published; successful clips remain published. Retry failed items: {}", failed.join("; "))) }
}

fn persist_clip_metadata(final_dir:&Path,metadata:&serde_json::Value)->Result<(),String>{
    let temp=final_dir.join(format!(".pepper-clips.{}.part",std::process::id()));
    fs::write(&temp,serde_json::to_vec_pretty(metadata).map_err(|error|error.to_string())?).map_err(|error|error.to_string())?;
    replace_client_metadata(&temp,&final_dir.join(".pepper-clips.json"))
}

fn validate_clip_selections(client: &Path, selections: &[ClipSelection]) -> Result<(), String> {
    let root=client.join("03_EXPORTS/CLIPS"); let mut errors=Vec::new();
    for selection in selections {
        let file=Path::new(&selection.name);
        if file.file_name().and_then(|name|name.to_str())!=Some(selection.name.as_str()) { errors.push(format!("{}: invalid filename",selection.name)); continue; }
        let source=root.join(&selection.name);
        let meta=match fs::metadata(&source){Ok(meta) if meta.is_file()=>meta,_=>{errors.push(format!("{}: source file is missing",selection.name));continue;}};
        let modified=meta.modified().ok().and_then(|value|value.duration_since(std::time::UNIX_EPOCH).ok()).map(|value|value.as_millis()).unwrap_or(0);
        let digest=sha256_file(&source).map_err(|error|format!("{}: cannot verify source: {error}",selection.name))?;
        if meta.len()!=selection.size||modified!=selection.modified_ms||digest!=selection.sha256 { errors.push(format!("{}: source changed since confirmation; refresh and confirm the selection again",selection.name)); }
    }
    if errors.is_empty(){Ok(())}else{Err(errors.join("; "))}
}

#[tauri::command]
async fn unpublish_final(app: tauri::AppHandle, client_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if thumbnail::enabled(Path::new(&client_path)) {
            thumbnail::call(&app, Path::new(&client_path), serde_json::json!({"action":"unpublish"}))?;
            return Ok("Archived FINAL package".into());
        }
        unpublish_final_for_client(Path::new(&client_path))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn migrate_project_finals(project_root: String) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || migrate_existing_finals(Path::new(&project_root)))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn set_watch_root(
    window: tauri::Window,
    project_root: String,
    state: tauri::State<'_, Arc<Mutex<WatchState>>>,
) -> Result<(), String> {
    let state = state.inner().clone();
    let generation = WATCH_GENERATION.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
    crate::background::run(move || set_watch_root_sync(window, project_root, state, generation)).await?
}

fn set_watch_root_sync(
    window: tauri::Window,
    project_root: String,
    state: Arc<Mutex<WatchState>>,
    generation: u64,
) -> Result<(), String> {
    let mut state = state
        .lock()
        .map_err(|_| "Watcher lock poisoned".to_string())?;
    if WATCH_GENERATION.load(std::sync::atomic::Ordering::SeqCst) != generation { return Ok(()); }
    if let Some(stop_tx) = state.stop_tx.take() {
        let _ = stop_tx.send(());
    }
    if let Some(handle) = state.thread.take() {
        let _ = handle.join();
    }
    state.watcher = None;
    state.project = None;

    if project_root.trim().is_empty() {
        return Ok(());
    }

    let root_path = PathBuf::from(&project_root);
    if !root_path.is_dir() {
        return Err("Project root is not a directory".to_string());
    }
    let root_canon = root_path.canonicalize().unwrap_or(root_path.clone());
    if WATCH_GENERATION.load(std::sync::atomic::Ordering::SeqCst) != generation { return Ok(()); }

    let (event_tx, event_rx) = mpsc::channel::<notify::Result<Event>>();
    let (stop_tx, stop_rx) = mpsc::channel::<()>();
    let app_handle = window.app_handle().clone();
    let project_root_clone = project_root.clone();
    let root_for_thread = root_canon.clone();
    state.project = Some(root_path.clone());

    let mut watcher = notify::recommended_watcher(move |res| {
        let _ = event_tx.send(res);
    })
    .map_err(|e| e.to_string())?;

    watcher
        .watch(&root_canon, RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;

    let handle = std::thread::spawn(move || {
        let debounce = Duration::from_millis(500);
        let mut pending = false;
        let mut pending_all_clients = false;
        let mut pending_clients = HashSet::new();
        let mut last_event = Instant::now();

        loop {
            if stop_rx.try_recv().is_ok() {
                break;
            }

            match event_rx.recv_timeout(Duration::from_millis(100)) {
                Ok(Ok(event)) => {
                    if let Some(client) = changed_notes_client(&event) {
                        let _ = app_handle.emit("client-notes-changed", client);
                    }
                    let (all_clients, changed_clients) = affected_clients(&event, &root_for_thread);
                    if all_clients || !changed_clients.is_empty() {
                        pending = true;
                        pending_all_clients |= all_clients;
                        if all_clients {
                            pending_clients.clear();
                        } else if !pending_all_clients {
                            pending_clients.extend(changed_clients);
                        }
                        last_event = Instant::now();
                    }
                }
                Ok(Err(_)) => {
                    pending = true;
                    pending_all_clients = true;
                    pending_clients.clear();
                    last_event = Instant::now();
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(_) => break,
            }

            if pending && last_event.elapsed() >= debounce {
                let mut client_names: Vec<String> = pending_clients.drain().collect();
                client_names.sort();
                let _ = app_handle.emit(
                    "clients-changed",
                    ClientsChanged {
                        project_root: project_root_clone.clone(),
                        client_names,
                        all_clients: pending_all_clients,
                    },
                );
                pending = false;
                pending_all_clients = false;
            }
        }
    });

    state.watcher = Some(watcher);
    state.stop_tx = Some(stop_tx);
    state.thread = Some(handle);
    crate::local_approval::kick_project(root_canon);
    Ok(())
}

#[tauri::command]
async fn create_client(app:tauri::AppHandle,project_root:String,client_name:String,client_type:String,huddle_template:Option<String>,season:Option<String>,resource_mappings:HashMap<String,String>,sponsored:Option<bool>,identity:Option<ClientIdentity>)->Result<(),String>{
    let templates_location = premiere_templates::saved_location(&app)?;
    tauri::async_runtime::spawn_blocking(move||create_client_with_identity(project_root,client_name,client_type,huddle_template,season,resource_mappings,sponsored.unwrap_or(false),identity,templates_location)).await.map_err(|error|error.to_string())?
}

#[tauri::command]
async fn list_addable_project_clients(project_root: String) -> Result<Vec<existing_client::AddableProjectClient>, String> {
    crate::background::run(move || existing_client::list_addable_project_clients(Path::new(&project_root))).await?
}

#[tauri::command]
async fn add_existing_project_client(
    project_root: String,
    client_path: String,
    client_type: Option<String>,
    copy_if_outside: Option<bool>,
) -> Result<existing_client::AddedExistingClient, String> {
    crate::background::run(move || {
        existing_client::add_existing_project_client(
            Path::new(&project_root),
            Path::new(&client_path),
            client_type.as_deref(),
            copy_if_outside.unwrap_or(false),
        )
    }).await?
}

#[tauri::command]
async fn set_client_huddle_template(client_path:String,huddle_template:String)-> Result<(), String> {
    crate::background::run(move || set_client_huddle_template_sync(client_path, huddle_template)).await?
}

fn set_client_huddle_template_sync(client_path:String,huddle_template:String)->Result<(),String>{
    if !matches!(huddle_template.as_str(),"VIDEO_CALL"|"PHYSICAL") { return Err("Choose a supported Huddle interview type".into()); }
    let root=PathBuf::from(&client_path);
    if !root.is_dir(){return Err("Client folder is unavailable".into());}
    let metadata_path=root.join(".pepper-client.json");
    let lock_path=root.join(".pepper-client-metadata.lock");
    let lock=std::fs::OpenOptions::new().write(true).create_new(true).open(&lock_path)
        .map_err(|e|format!("Client metadata is being updated elsewhere; retry shortly ({e})"))?;
    let update=(||{
        let mut metadata=if metadata_path.exists(){
            serde_json::from_slice::<serde_json::Value>(&fs::read(&metadata_path).map_err(|e|e.to_string())?)
                .map_err(|e|format!("Client metadata is invalid and was left unchanged: {e}"))?
        }else{serde_json::json!({"schema_version":1})};
        let existing_type=metadata.get("client_type").and_then(|v|v.as_str()).map(str::to_string);
        let folder_name=root.file_name().and_then(|v|v.to_str()).unwrap_or("").to_string();
        let config=workspace::config_for_client(&root);
        let recipe=config.as_ref().and_then(|config| {
            existing_type.as_deref().and_then(|id| workspace::client_type(config, id)).or_else(|| {
                let upper=folder_name.to_ascii_uppercase();
                config.client_types.iter().find(|item| upper.ends_with(&format!("_{}", workspace::folder_suffix(item))))
            })
        });
        let interview=recipe.is_some_and(workspace::interview_choice_enabled)
            || existing_type.as_deref().is_some_and(|value| value.eq_ignore_ascii_case("HUDDLE"))
            || folder_name.to_ascii_uppercase().ends_with("_HUDDLE");
        if !interview {return Err("This action is only available for types with an interview choice".into())}
        let object=metadata.as_object_mut().ok_or("Client metadata must be a JSON object")?;
        object.insert("schema_version".into(),serde_json::json!(1));
        if existing_type.is_none() {
            object.insert("client_type".into(),serde_json::json!(recipe.map(|item| item.id.to_ascii_uppercase()).unwrap_or_else(|| "HUDDLE".into())));
        }
        object.insert("huddle_template".into(),serde_json::json!(huddle_template));
        object.insert("details_updated_ms".into(), chrono::Utc::now().timestamp_millis().into());
        let temp=root.join(format!(".pepper-client-{}.tmp",uuid::Uuid::new_v4()));
        fs::write(&temp,serde_json::to_vec_pretty(&metadata).map_err(|e|e.to_string())?).map_err(|e|e.to_string())?;
        replace_client_metadata(&temp,&metadata_path)?;
        Ok(())
    })();
    drop(lock);let _=fs::remove_file(lock_path);update
}

/// Sponsorship is shared with thumbnail ingestion through the client manifest.
fn approval_company(exports: &Path, version: &ExportVersion) -> Option<String> {
    let directory = Path::new(&version.relative_path).parent()?;
    if directory != Path::new("APPROVAL") { return None; }
    let path = exports.join(directory).join("JSON").join(format!("{}.review.json", version.filename));
    let manifest: serde_json::Value = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
    Some(manifest.get("client")?.as_str()?.trim().to_owned())
}

#[tauri::command]
async fn request_approval_identity_refresh(client_path:String)->Result<(),String>{
    crate::background::run(move||{
        let root=PathBuf::from(client_path);
        if !root.is_dir(){return Err("Client folder is unavailable".into())}
        if root.join("04_FINAL").read_dir().map(|entries|entries.flatten().any(|e|is_video_file(&e.path()))).unwrap_or(false){return Err("This entry is already published".into())}
        let exports=root.join("03_EXPORTS");
        let versions=scan_approval_versions(&exports)?;
        let version=versions.first().ok_or("No approval copy is available")?;
        let stem=version.filename.strip_suffix("_APPROVAL_1080p_WM_TC.mp4").ok_or("Unsupported approval filename")?;
        let filename=format!("{stem}.mp4");
        let pending=exports.join("APPROVAL/PENDING").join(&filename);
        let source=if pending.is_file(){format!("APPROVAL/PENDING/{filename}")}else if exports.join(&filename).is_file(){filename}else{return Err("The original clean export is unavailable".into())};
        let marker=exports.join(".pepper-approval-refresh.json");
        let mut file=fs::OpenOptions::new().write(true).create_new(true).open(marker).map_err(|e|format!("An approval refresh is already pending or cannot be requested ({e})"))?;
        file.write_all(&serde_json::to_vec(&serde_json::json!({"request_id":uuid::Uuid::new_v4().to_string(),"source":source})).map_err(|e|e.to_string())?).and_then(|_|file.sync_all()).map_err(|e|e.to_string())?;
        crate::local_approval::kick_client(root);
        Ok(())
    }).await?
}

#[tauri::command]
async fn set_client_identity(client_path: String, identity: ClientIdentity) -> Result<(), String> {
    update_client_identity(client_path, identity, IdentityEdit::Replace).await.map(|_| ())
}

#[tauri::command]
async fn override_company_name(client_path: String, identity: ClientIdentity) -> Result<(), String> {
    update_client_identity(client_path, identity, IdentityEdit::Names).await.map(|_| ())
}

enum IdentityEdit { Replace, Names, Person(IdentityPerson, Option<IdentityPerson>) }

#[tauri::command]
async fn add_client_person(client_path: String, identity: ClientIdentity, person: IdentityPerson) -> Result<ClientIdentity, String> {
    update_client_identity(client_path, identity, IdentityEdit::Person(person, None)).await
}

#[tauri::command]
async fn edit_client_person(client_path: String, identity: ClientIdentity, person: IdentityPerson, original: IdentityPerson) -> Result<ClientIdentity, String> {
    update_client_identity(client_path, identity, IdentityEdit::Person(person, Some(original))).await
}

async fn update_client_identity(client_path: String, mut identity: ClientIdentity, edit: IdentityEdit) -> Result<ClientIdentity, String> {
    crate::background::run(move || {
        identity.validate()?;
        let root = PathBuf::from(client_path);
        if !root.is_dir() { return Err("Client folder is unavailable".into()); }
        let lock_path = root.join(".pepper-client-metadata.lock");
        let lock = fs::OpenOptions::new().write(true).create_new(true).open(&lock_path)
            .map_err(|e| format!("Client details are being updated elsewhere; retry shortly ({e})"))?;
        let result = (|| {
            let path = root.join(".pepper-client.json");
            let mut metadata = match fs::read(&path) {
                Ok(bytes) => serde_json::from_slice::<serde_json::Value>(&bytes).map_err(|e| e.to_string())?,
                Err(e) if e.kind() == io::ErrorKind::NotFound => serde_json::json!({"schema_version":1}),
                Err(e) => return Err(e.to_string()),
            };
            if let IdentityEdit::Person(person, original) = edit {
                // Merge one change into the latest shared copy under the metadata lock.
                if !metadata["identity"].is_null() {
                    identity = serde_json::from_value(metadata["identity"].clone()).map_err(|e| e.to_string())?;
                } else if !identity.people.is_empty() {
                    return Err("Client details changed. Refresh and retry.".into());
                }
                if !identity.companies.iter().any(|c| c.id == person.company_id) {
                    return Err("Companies changed. Refresh and retry.".into());
                }
                if let Some(original) = original {
                    let current = identity.people.iter_mut().find(|p| p.id == person.id)
                        .ok_or("This person was removed. Refresh and retry.")?;
                    if *current != original {
                        return Err("This person was edited elsewhere. Refresh before editing again.".into());
                    }
                    *current = person;
                } else {
                    identity.people.push(person);
                }
                identity.validate()?;
            } else if let IdentityEdit::Names = edit {
                let folder = root.file_name().and_then(|v|v.to_str()).ok_or("Invalid client folder")?;
                let kind = metadata["client_type"].as_str().or_else(||folder.rsplit_once('_').map(|v|v.1))
                    .ok_or("Missing client type")?;
                let previous = if !metadata["identity"].is_null() {
                    let mut current: ClientIdentity = serde_json::from_value(metadata["identity"].clone()).map_err(|e| e.to_string())?;
                    let previous = video_numbers::company_token(&current);
                    if current.companies.len() != identity.companies.len() { return Err("Companies changed. Refresh and retry.".into()); }
                    for company in &mut current.companies {
                        company.name = identity.companies.iter().find(|v|v.id == company.id)
                            .ok_or("Companies changed. Refresh and retry.")?.name.trim().to_owned();
                    }
                    current.validate()?;
                    identity = current;
                    previous
                } else {
                    if !identity.people.is_empty() { return Err("Client details changed. Refresh and retry.".into()); }
                    folder.rsplit_once('_').map_or(folder, |v|v.0).to_owned()
                };
                let base = video_numbers::company_token(&identity);
                if previous.to_lowercase() != base.to_lowercase() {
                    let (_, n) = video_numbers::reserve(root.parent().ok_or("Invalid project")?, &base, kind)?;
                    metadata["video_number"] = serde_json::json!(n);
                }
            }
            let object = metadata.as_object_mut().ok_or("Client metadata must be an object")?;
            object.insert("identity".into(), serde_json::to_value(&identity).map_err(|e|e.to_string())?);
            object.insert("details_updated_ms".into(), chrono::Utc::now().timestamp_millis().into());
            let temp=root.join(format!(".pepper-client-{}.tmp",uuid::Uuid::new_v4()));
            let result=(|| {
                let mut file=fs::OpenOptions::new().write(true).create_new(true).open(&temp).map_err(|e|e.to_string())?;
                file.write_all(&serde_json::to_vec_pretty(&metadata).map_err(|e|e.to_string())?).and_then(|_|file.sync_all()).map_err(|e|e.to_string())?;
                drop(file); replace_client_metadata(&temp,&path)
            })();
            if result.is_err(){let _=fs::remove_file(temp);} result
        })();
        drop(lock);let _=fs::remove_file(lock_path);result.map(|_|identity)
    }).await?
}

#[tauri::command]
async fn set_client_sponsored(client_path: String, sponsored: bool) -> Result<(), String> {
    crate::background::run(move || set_client_sponsored_sync(client_path, sponsored)).await?
}

#[tauri::command]
async fn set_client_pinned(client_path: String, pinned: bool, only_if_unset: Option<bool>) -> Result<(), String> {
    crate::background::run(move || set_client_flag_sync(client_path, "pinned", pinned, only_if_unset.unwrap_or(false))).await?
}

fn set_client_sponsored_sync(client_path: String, sponsored: bool) -> Result<(), String> {
    set_client_flag_sync(client_path, "sponsored", sponsored, false)
}

fn set_client_flag_sync(client_path: String, flag: &str, value: bool, only_if_unset: bool) -> Result<(), String> {
    let root = PathBuf::from(client_path);
    if !root.is_dir() { return Err("Client folder is unavailable".into()); }
    let metadata_path = root.join(".pepper-client.json");
    let lock_path = root.join(".pepper-client-metadata.lock");
    let lock = fs::OpenOptions::new().write(true).create_new(true).open(&lock_path)
        .map_err(|error| format!("Client metadata is being updated elsewhere; retry shortly ({error})"))?;
    let update = (|| {
        let mut metadata = match fs::read(&metadata_path) {
            Ok(bytes) => serde_json::from_slice::<serde_json::Value>(&bytes)
                .map_err(|error| format!("Client metadata is invalid and was left unchanged: {error}"))?,
            Err(error) if error.kind() == io::ErrorKind::NotFound => serde_json::json!({"schema_version": 1}),
            Err(error) => return Err(format!("Could not read client metadata: {error}")),
        };
        if only_if_unset && metadata.get(flag).is_some() { return Ok(()); }
        let details = if flag == "pinned" {
            serde_json::json!(client_details_ms(&metadata, &metadata_path))
        } else {
            chrono::Utc::now().timestamp_millis().into()
        };
        let object = metadata.as_object_mut().ok_or("Client metadata must be a JSON object")?;
        object.insert("details_updated_ms".into(), details);
        object.insert(flag.into(), serde_json::json!(value));
        let temp = root.join(format!(".pepper-client-{}.tmp", uuid::Uuid::new_v4()));
        let result = (|| {
            let mut file = fs::OpenOptions::new().write(true).create_new(true).open(&temp)
                .map_err(|error| error.to_string())?;
            file.write_all(&serde_json::to_vec_pretty(&metadata).map_err(|error| error.to_string())?)
                .and_then(|()| file.sync_all()).map_err(|error| error.to_string())?;
            drop(file);
            replace_client_metadata(&temp, &metadata_path)
        })();
        if result.is_err() { let _ = fs::remove_file(&temp); }
        result
    })();
    drop(lock);
    let _ = fs::remove_file(lock_path);
    update
}

#[cfg(not(windows))]
fn replace_client_metadata(from:&Path,to:&Path)->Result<(),String>{fs::rename(from,to).map_err(|e|e.to_string())}
#[cfg(windows)]
fn replace_client_metadata(from:&Path,to:&Path)->Result<(),String>{
    use std::os::windows::ffi::OsStrExt;
    use windows::Win32::Storage::FileSystem::{MoveFileExW,MOVEFILE_REPLACE_EXISTING,MOVEFILE_WRITE_THROUGH};
    let from:Vec<u16>=from.as_os_str().encode_wide().chain(Some(0)).collect();let to:Vec<u16>=to.as_os_str().encode_wide().chain(Some(0)).collect();
    unsafe{MoveFileExW(windows::core::PCWSTR(from.as_ptr()),windows::core::PCWSTR(to.as_ptr()),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH)}.map_err(|e|e.to_string())
}
#[cfg(test)]
fn create_client_sync(
    project_root: String,
    client_name: String,
    client_type: String,
    huddle_template: Option<String>,
    season: Option<String>,
) -> Result<(), String> {
    create_client_with_resources(project_root, client_name, client_type, huddle_template, season, HashMap::new(), false)
}

#[cfg(test)]
fn create_client_with_resources(
    project_root: String,
    client_name: String,
    client_type: String,
    huddle_template: Option<String>,
    season: Option<String>,
    resource_mappings: HashMap<String, String>,
    sponsored: bool,
) -> Result<(), String> {
    create_client_with_identity(project_root,client_name,client_type,huddle_template,season,resource_mappings,sponsored,None,None)
}

fn create_client_with_identity(
    project_root: String,
    client_name: String,
    client_type: String,
    huddle_template: Option<String>,
    season: Option<String>,
    resource_mappings: HashMap<String, String>,
    sponsored: bool,
    identity: Option<ClientIdentity>,
    templates_location: Option<String>,
) -> Result<(), String> {
    let identity=Some(identity.unwrap_or_else(||ClientIdentity {
        companies:vec![IdentityCompany{id:uuid::Uuid::new_v4().to_string(),name:client_name.strip_suffix(&format!("_{}",client_type.to_uppercase())).unwrap_or(&client_name).replace('_'," ")}],people:vec![]
    }));
    if let Some(value) = &identity { value.validate()?; }
    let project_root = PathBuf::from(project_root);
    let workspace_root = project_root.parent().map(Path::to_path_buf);
    let config = workspace::load_for_project(&project_root)?;
    let selected_type = config.as_ref().and_then(|config| workspace::client_type(config, &client_type));
    let profile = config.as_ref().and_then(|config| workspace::profile_for_project(config, &project_root));
    if let Some(config) = &config {
        let profile = profile.ok_or_else(|| "No project profile is configured for this project".to_string())?;
        if !profile.allowed_client_type_ids.iter().any(|id| id.eq_ignore_ascii_case(&client_type)) {
            return Err("This client type is not allowed by the project's shared profile".into());
        }
        if selected_type.is_none() { return Err("This client type is not defined in shared workspace settings".into()); }
        if !config.folder_templates.iter().any(|template| selected_type.is_some_and(|client_type| template.id == client_type.folder_template_id)) {
            return Err("The selected client type has no valid folder structure".into());
        }
    }
    if Path::new(&client_name).components().count() != 1 || client_name.trim().is_empty()
        || client_name.chars().any(|character| matches!(character, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' ) || character.is_control())
        || client_name.ends_with('.') || client_name.ends_with(' ')
    { return Err("Choose a valid client folder name".into()); }
    let has_season_feature = selected_type.is_some_and(|item| workspace::type_has_output(item, "seasons"));
    let is_season_project = if config.is_some() { has_season_feature } else { workspace::season_support_available(&project_root)? && client_type.eq_ignore_ascii_case("MARIYAMEETS") };
    if season.is_some() && !is_season_project {
        return Err("Season selection is available only for a client type with season support".into());
    }
    let client_parent = if is_season_project {
        let seasons = mariya_meets_seasons(&project_root)?;
        let selected = match season {
            Some(selected) if seasons.contains(&selected) => selected,
            Some(_) => return Err("Selected season no longer exists. Choose an existing season.".to_string()),
            None => seasons.into_iter().next().ok_or_else(|| "Create a season before adding a Mariya Meets project".to_string())?,
        };
        project_root.join(selected)
    } else { project_root.clone() };
    let client_parent_canonical = client_parent.canonicalize().map_err(|error| format!("Client destination is unavailable: {error}"))?;
    let project_canonical = project_root.canonicalize().map_err(|error| format!("Project folder is unavailable: {error}"))?;
    if !client_parent_canonical.starts_with(&project_canonical) {
        return Err("Client destination must remain inside the project folder".into());
    }
    if let Some(workspace_root) = &workspace_root {
        let workspace_canonical = workspace_root.canonicalize().map_err(|error| format!("Workspace root is unavailable: {error}"))?;
        if project_canonical.parent() != Some(workspace_canonical.as_path()) {
            return Err("Project folder must be a direct child of the selected workspace root".into());
        }
    }
    if client_name.eq_ignore_ascii_case(".pepper") || client_name.starts_with(".pepper-client-setup-") {
        return Err("Choose a client name that does not use a Pepper metadata name".into());
    }
    let template_source = match (&config, selected_type) {
        (Some(config), Some(kind)) => edit_project::template_source(
            &project_root, config, kind, huddle_template.as_deref(), &resource_mappings, templates_location.as_deref(),
        )?,
        _ => None,
    };

    let suffix = format!("_{}",client_type.to_uppercase());
    let base = client_name.strip_suffix(&suffix).filter(|s| !s.is_empty()).ok_or("Invalid client type suffix")?;
    let (client_name, video_number) = video_numbers::reserve(&client_parent,base,&client_type)?;
    let client_root = client_parent.join(&client_name);
    match fs::symlink_metadata(&client_root) {
        Ok(_) => return Err("Client folder already exists".to_string()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(format!("Could not inspect client destination: {error}")),
    }

    let stage = client_parent.join(format!(".pepper-client-setup-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&stage).map_err(|error| format!("Could not prepare new client folder: {error}"))?;
    let build_result = (|| -> Result<(), String> {
        let folder_template = config.as_ref().and_then(|config| selected_type.and_then(|kind| config.folder_templates.iter().find(|template| template.id == kind.folder_template_id)));
        if let Some(template) = folder_template {
            for folder in template.folders.iter().filter(|folder| folder.enabled) {
                ensure_dir(&workspace::join_relative(&stage, &folder.path)).map_err(|error| error.to_string())?;
            }
        } else {
            for dir in TEMPLATE_DIRS.iter() { ensure_dir(&stage.join(dir)).map_err(|error| error.to_string())?; }
        }
        let folder_destinations: HashMap<String, String> = folder_template
            .map(|template| {
                template
                    .folders
                    .iter()
                    .filter(|folder| folder.enabled && folder.purpose != "other")
                    .map(|folder| (folder.purpose.clone(), folder.path.replace('\\', "/")))
                    .collect()
            })
            .unwrap_or_default();
        let metadata = serde_json::json!({
            "schema_version": 1,
            "identity": identity,
            "video_number": video_number,
            "client_type": client_type,
            "sponsored": sponsored,
            "huddle_template": if selected_type.is_some_and(workspace::interview_choice_enabled) || client_type.eq_ignore_ascii_case("HUDDLE") { huddle_template.as_deref() } else { None },
            "folder_destinations": folder_destinations,
        });
        fs::write(stage.join(".pepper-client.json"), serde_json::to_vec_pretty(&metadata).map_err(|e|e.to_string())?)
            .map_err(|e|format!("Unable to save client type metadata: {e}"))?;
        if let Some(template_source) = template_source {
            let suffixes = config.as_ref().map(workspace::configured_suffixes).unwrap_or_default();
            let suffix_refs: Vec<&str> = if suffixes.is_empty() {
                CLIENT_TYPES.to_vec()
            } else {
                suffixes.iter().map(String::as_str).collect()
            };
            let template_dest = stage.join("02_EDIT").join(client_project_filename_with_suffixes(&client_name, &suffix_refs));
            fs::copy(&template_source, &template_dest).map_err(|e| format!("Failed to copy Premiere template from {}: {}", template_source.display(), e))?;
        }
        Ok(())
    })();
    if let Err(error) = build_result {
        let _ = fs::remove_dir_all(&stage);
        return Err(error);
    }
    if let Err(error) = fs::rename(&stage, &client_root) {
        let _ = fs::remove_dir_all(&stage);
        return Err(format!("Could not activate the new client folder; existing project data remains unchanged: {error}"));
    }
    Ok(())
}

#[tauri::command]
async fn project_has_sort_logs(project_root: String) -> Result<bool, String>{
    crate::background::run(move || project_has_sort_logs_sync(project_root)).await?
}

fn project_has_sort_logs_sync(project_root: String) -> Result<bool, String>{
    let project = Path::new(&project_root);
    if !project.is_dir() {
        return Err(format!("Project folder is unavailable: {}", project.display()));
    }
    let log_dir = project.join("_logs");
    let entries = match fs::read_dir(&log_dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(format!("Unable to inspect {}: {error}", log_dir.display())),
    };
    for entry in entries {
        let entry = entry.map_err(|error| error.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        if entry.file_type().map_err(|error| error.to_string())?.is_file()
            && name.starts_with("sort_log_")
            && name.ends_with(".csv")
        {
            return Ok(true);
        }
    }
    Ok(false)
}

#[tauri::command]
async fn fix_client(project_root: String, client_name: String) -> Result<(), String> {
    crate::background::run(move || fix_client_sync(project_root, client_name)).await?
}

fn fix_client_sync(project_root: String, client_name: String) -> Result<(), String>{
    let client_root = PathBuf::from(project_root).join(&client_name);
    if !client_root.exists() {
        return Err("Client folder does not exist".to_string());
    }
    if client_name.starts_with("XX") {
        return Err("Folder is not recognized as a client".to_string());
    }

    for dir in TEMPLATE_DIRS.iter() {
        let path = client_root.join(dir);
        if !path.exists() {
            ensure_dir(&path).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
async fn sort_files(
    window: tauri::Window,
    project_root: String,
    client_name: String,
    mode: String,
    operation: String,
    dry_run: bool,
    paths: Vec<String>,
    destination_folder: Option<String>,
    destination_routes: Option<Vec<media_drop::DropRoute>>,
) -> Result<SortResult, String> {
    let window_clone = window.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let client_root = PathBuf::from(&project_root).join(&client_name);
        if let Some(folder) = &destination_folder { media_drop::destination(&client_root, folder)?; }
        let planned_routes = destination_routes.as_ref().map(|routes| media_drop::validate_routes(&client_root, &paths, routes)).transpose()?;
        let explicit_destination = destination_folder.is_some() || planned_routes.is_some();
        let operation = sort_transfer::destination_operation(&operation, explicit_destination).to_string();
        let files = list_files(&paths);
        let mut files: Vec<PathBuf> = files;
        if !explicit_destination && mode != "AUTO" {
            files = files
                .into_iter()
                .filter(|path| is_allowed_for_mode(&mode, path))
                .collect();
        }
        let mut unique_files = Vec::new();
        let mut seen_sources = HashSet::new();
        for file_path in files {
            let key = fs::canonicalize(&file_path).unwrap_or_else(|_| file_path.clone());
            if seen_sources.insert(key.clone()) {
                unique_files.push(key);
            }
        }
        let files = unique_files;
        let total = files.len();
        let bytes_total = files.iter().filter_map(|path| fs::metadata(path).ok()).map(|metadata| metadata.len()).sum::<u64>();
        let mut bytes_done = 0u64;
        if total == 0 {
            return Err("No files matched the selected mode.".to_string());
        }
        let mut processed = 0usize;
        let mut failed = 0usize;
        let mut skipped = 0usize;
        let mut entries: Vec<SortEntry> = Vec::new();
        let mut reserved_names = HashSet::new();
        let username = username();
        let mut ensured_dirs = HashSet::new();
        let mut workspace_destinations: HashMap<String, String> = HashMap::new();

        let log_dir = PathBuf::from(&project_root).join("_logs");
        if !dry_run {
            ensure_dir(&log_dir).map_err(|e| e.to_string())?;
            let _ = prune_logs(&log_dir, 30, 200);
        }
        let log_file_name = format!(
            "sort_log_{}.csv",
            chrono::Local::now().format("%Y-%m-%d")
        );
        let log_path = log_dir.join(log_file_name);
        if !dry_run {
            write_log_header(&log_path).map_err(|e| e.to_string())?;
        }

        for file_path in files {
            processed += 1;
            let source_path = file_path.to_string_lossy().to_string();
            let resolved_mode = if explicit_destination {
                Some("FOLDER")
            } else if mode == "AUTO" {
                detect_mode_for_path(&file_path)
            } else {
                Some(mode.as_str())
            };
            let resolved_mode = match resolved_mode {
                Some(found) => found,
                None => {
                    skipped += 1;
                    entries.push(SortEntry {
                        timestamp: chrono::Local::now().to_rfc3339(),
                        username: username.clone(),
                        mode: mode.clone(),
                        client: client_name.clone(),
                        operation: operation.clone(),
                        source_path: source_path.clone(),
                        dest_path: "".to_string(),
                        result: "skipped".to_string(),
                        error_message: "Unsupported file type".to_string(),
                    });
                    let _ = window_clone.emit(
                        "sort-progress",
                        SortProgress {
                            processed,
                            total,
                            bytes_done,
                            bytes_total,
                            current: source_path,
                            result: "skipped".to_string(),
                        },
                    );
                    continue;
                }
            };
            let legacy_destination = if explicit_destination { "" } else {
                destination_for_mode(resolved_mode).ok_or_else(|| "Unknown mode selected".to_string())?
            };
            let client_path = PathBuf::from(&project_root).join(&client_name);
            let route_key = format!("{}|{}", client_name.to_ascii_lowercase(), resolved_mode);
            let destination_rel = if let Some(folder) = planned_routes.as_ref().and_then(|routes| routes.get(&file_path)) {
                folder.clone()
            } else if let Some(folder) = &destination_folder {
                folder.clone()
            } else if let Some(destination) = workspace_destinations.get(&route_key) {
                destination.clone()
            } else {
                let destination = purpose_for_mode(resolved_mode)
                    .map(|purpose| workspace::destination_for_client_in_config(&client_path, purpose, None))
                    .transpose()?
                    .flatten()
                    .unwrap_or_else(|| legacy_destination.to_string());
                workspace_destinations.insert(route_key, destination.clone());
                destination
            };
            let dest_dir = workspace::join_relative(&client_path, &destination_rel);
            if !dry_run && ensured_dirs.insert(dest_dir.clone()) {
                ensure_client_destination_dir(&client_path, &dest_dir)?;
            }
            let file_name = match file_path.file_name().and_then(|n| n.to_str()) {
                Some(name) => name.to_string(),
                None => {
                    failed += 1;
                    entries.push(SortEntry {
                        timestamp: chrono::Local::now().to_rfc3339(),
                        username: username.clone(),
                        mode: resolved_mode.to_string(),
                        client: client_name.clone(),
                        operation: operation.clone(),
                        source_path: source_path.clone(),
                        dest_path: "".to_string(),
                        result: "failed".to_string(),
                        error_message: "Invalid file name".to_string(),
                    });
                    let _ = window_clone.emit(
                        "sort-progress",
                        SortProgress {
                            processed,
                            total,
                            bytes_done,
                            bytes_total,
                            current: source_path,
                            result: "failed".to_string(),
                        },
                    );
                    continue;
                }
            };

            let dest_path = unique_destination_path(&dest_dir, &file_name, &mut reserved_names);
            let dest_path_str = dest_path.to_string_lossy().to_string();
            let timestamp = chrono::Local::now().to_rfc3339();

            let file_size = fs::metadata(&file_path).map(|metadata| metadata.len()).unwrap_or(0);
            let _ = window_clone.emit("sort-progress", SortProgress {
                processed: processed - 1, total, current: source_path.clone(), result: "transferring".into(), bytes_done, bytes_total,
            });
            let base_bytes = bytes_done;
            let mut copied_bytes = 0u64;
            let mut last_update = Instant::now();
            let mut report_copy = |copied: u64| {
                copied_bytes = copied;
                if last_update.elapsed() >= Duration::from_millis(80) {
                    last_update = Instant::now();
                    let _ = window_clone.emit("sort-progress", SortProgress {
                        processed: processed - 1, total, current: source_path.clone(), result: "transferring".into(),
                        bytes_done: base_bytes.saturating_add(copied), bytes_total,
                    });
                }
            };

            let result = if dry_run {
                skipped += 1;
                SortEntry {
                    timestamp,
                    username: username.clone(),
                    mode: resolved_mode.to_string(),
                    client: client_name.clone(),
                    operation: operation.clone(),
                    source_path: source_path.clone(),
                    dest_path: dest_path_str.clone(),
                    result: "skipped".to_string(),
                    error_message: "Dry run".to_string(),
                }
            } else {
                match operation.as_str() {
                    "copy" => match sort_transfer::copy(&file_path, &dest_path, &mut report_copy) {
                        Ok(_) => SortEntry {
                            timestamp,
                            username: username.clone(),
                            mode: resolved_mode.to_string(),
                            client: client_name.clone(),
                            operation: operation.clone(),
                            source_path: source_path.clone(),
                            dest_path: dest_path_str.clone(),
                            result: "ok".to_string(),
                            error_message: "".to_string(),
                        },
                        Err(err) => {
                            failed += 1;
                            SortEntry {
                                timestamp,
                                username: username.clone(),
                                mode: resolved_mode.to_string(),
                                client: client_name.clone(),
                                operation: operation.clone(),
                                source_path: source_path.clone(),
                                dest_path: dest_path_str.clone(),
                                result: "failed".to_string(),
                                error_message: err.to_string(),
                            }
                        }
                    },
                    "move" => match fs::rename(&file_path, &dest_path) {
                        Ok(_) => SortEntry {
                            timestamp,
                            username: username.clone(),
                            mode: resolved_mode.to_string(),
                            client: client_name.clone(),
                            operation: operation.clone(),
                            source_path: source_path.clone(),
                            dest_path: dest_path_str.clone(),
                            result: "ok".to_string(),
                            error_message: "".to_string(),
                        },
                        Err(err) => {
                            let raw = err.raw_os_error();
                            if raw == Some(EXDEV) || raw == Some(WINDOWS_NOT_SAME_DEVICE) {
                                match sort_transfer::copy(&file_path, &dest_path, &mut report_copy) {
                                    Ok(_) => match remove_file_with_retry(&file_path) {
                                        Ok(_) => SortEntry {
                                            timestamp,
                                            username: username.clone(),
                                            mode: resolved_mode.to_string(),
                                            client: client_name.clone(),
                                            operation: operation.clone(),
                                            source_path: source_path.clone(),
                                            dest_path: dest_path_str.clone(),
                                            result: "ok".to_string(),
                                            error_message: "".to_string(),
                                        },
                                        Err(remove_err) => {
                                            let rollback_msg = if dest_path.exists() {
                                                match fs::remove_file(&dest_path) {
                                                    Ok(_) => "Copied file was rolled back.".to_string(),
                                                    Err(rb_err) => {
                                                        format!("Rollback failed ({}).", rb_err)
                                                    }
                                                }
                                            } else {
                                                "Copied file was already missing.".to_string()
                                            };
                                            let hint = if remove_err.kind() == io::ErrorKind::PermissionDenied {
                                                " Source file is likely open in another app."
                                            } else {
                                                ""
                                            };
                                            failed += 1;
                                            SortEntry {
                                                timestamp,
                                                username: username.clone(),
                                                mode: resolved_mode.to_string(),
                                                client: client_name.clone(),
                                                operation: operation.clone(),
                                                source_path: source_path.clone(),
                                                dest_path: dest_path_str.clone(),
                                                result: "failed".to_string(),
                                                error_message: format!(
                                                    "Move failed: could not remove source ({}).{} {}",
                                                    remove_err, hint, rollback_msg
                                                ),
                                            }
                                        }
                                    },
                                    Err(err) => {
                                        failed += 1;
                                        SortEntry {
                                            timestamp,
                                            username: username.clone(),
                                            mode: resolved_mode.to_string(),
                                            client: client_name.clone(),
                                            operation: operation.clone(),
                                            source_path: source_path.clone(),
                                            dest_path: dest_path_str.clone(),
                                            result: "failed".to_string(),
                                            error_message: err.to_string(),
                                        }
                                    }
                                }
                            } else {
                                failed += 1;
                                SortEntry {
                                    timestamp,
                                    username: username.clone(),
                                    mode: resolved_mode.to_string(),
                                    client: client_name.clone(),
                                    operation: operation.clone(),
                                    source_path: source_path.clone(),
                                    dest_path: dest_path_str.clone(),
                                    result: "failed".to_string(),
                                    error_message: err.to_string(),
                                }
                            }
                        }
                    },
                    _ => {
                        failed += 1;
                        SortEntry {
                            timestamp,
                            username: username.clone(),
                            mode: resolved_mode.to_string(),
                            client: client_name.clone(),
                            operation: operation.clone(),
                            source_path: source_path.clone(),
                            dest_path: dest_path_str.clone(),
                            result: "failed".to_string(),
                            error_message: "Unknown operation".to_string(),
                        }
                    }
                }
            };

            bytes_done = bytes_done.saturating_add(if result.result == "ok" { file_size.max(copied_bytes) } else { copied_bytes });
            let result_status = result.result.clone();
            entries.push(result);

            let _ = window_clone.emit(
                "sort-progress",
                SortProgress {
                    processed,
                    total,
                    bytes_done,
                    bytes_total,
                    current: source_path,
                    result: result_status,
                },
            );
        }

        if !dry_run {
            append_log(&log_path, &entries).map_err(|e| e.to_string())?;
        } else if !log_dir.exists() {
            ensure_dir(&log_dir).map_err(|e| e.to_string())?;
        }

        Ok(SortResult {
            processed,
            failed,
            skipped,
            entries,
            log_path: log_path.to_string_lossy().to_string(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn undo_batch(entries: Vec<UndoEntry>) -> Result<UndoResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut processed = 0usize;
        let mut failed = 0usize;
        let mut results = Vec::new();

        for entry in entries {
            processed += 1;
            let source = PathBuf::from(&entry.source_path);
            let dest = PathBuf::from(&entry.dest_path);
            let outcome = match entry.operation.as_str() {
                "move" => {
                    if !dest.exists() {
                        Err("Destination missing".to_string())
                    } else if source.exists() {
                        Err("Source already exists".to_string())
                    } else {
                        if let Some(parent) = source.parent() {
                            ensure_dir(parent).map_err(|e| e.to_string())?;
                        }
                        match fs::rename(&dest, &source) {
                            Ok(_) => Ok(()),
                            Err(err) => Err(err.to_string()),
                        }
                    }
                }
                "copy" => {
                    if dest.exists() {
                        match fs::remove_file(&dest) {
                            Ok(_) => Ok(()),
                            Err(err) => Err(err.to_string()),
                        }
                    } else {
                        Ok(())
                    }
                }
                _ => Err("Unknown operation".to_string()),
            };

            match outcome {
                Ok(_) => results.push(UndoEntryResult {
                    source_path: entry.source_path,
                    dest_path: entry.dest_path,
                    result: "ok".to_string(),
                    error_message: "".to_string(),
                }),
                Err(message) => {
                    failed += 1;
                    results.push(UndoEntryResult {
                        source_path: entry.source_path,
                        dest_path: entry.dest_path,
                        result: "failed".to_string(),
                        error_message: message,
                    });
                }
            }
        }

        Ok(UndoResult {
            processed,
            failed,
            entries: results,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol("peppermedia", |_ctx, request, responder| {
            std::thread::spawn(move || {
                responder.respond(crate::media_playback::protocol_response(request));
            });
        })
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            let runtime = app.state::<frameio::Runtime>();
            for argument in argv {
                let _ = runtime.accept_auth_callback(&argument);
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(audio::Audio::default())
        .manage(frameio::Runtime::default())
        .manage(restream::Runtime::default())
        .setup(|app| {
            use tauri_plugin_deep_link::DeepLinkExt;
            #[cfg(windows)]
            app.deep_link().register_all()?;
            camera_sync::prepare_runtime();
            #[cfg(target_os = "macos")]
            macos_menu::install(app)?;
            let app_handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                let runtime = app_handle.state::<frameio::Runtime>();
                for url in event.urls() {
                    let _ = runtime.accept_auth_callback(url.as_str());
                }
            });
            // Keep the packaged Huddle asset scope, and also allow the configured
            // workspace so another site can preview media after an override.
            app.asset_protocol_scope()
                .allow_directory(site_defaults::workspace_root(), true)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            #[cfg(windows)]
            pepper_update::download_pepper_update,
            #[cfg(windows)]
            pepper_update::install_pepper_update,
            render_pool::approval_pool,
            nas_storage::nas_get_storage,
            ingest::ingest_load,
            computer_names::computer_names_load,
            computer_names::computer_name_save,
            audio::audio_command,
            media_browser::media_valid_client_paths,
            media_browser::media_source_locations,
            media_browser::media_browse_folder,
            media_browser::media_resolve_files,
            media_browser::media_prepare_preview,
            media_browser::media_preview_poster,
            media_drop::client_media_drop_folders,
            media_drop::media_drop_kinds,
            media_drop::media_drop_preview,
            client_files::client_files_list,
            client_files::client_edit_notes_load,
            client_files::client_edit_notes_save,
            client_files::client_files_recordings,
            client_files::client_files_open_project,
            premiere_health::premiere_project_health_scan,
            file_drag::client_files_start_drag,
            ingest::ingest_progress,
            ingest::ingest_collect,
            ingest::ingest_source_plan,
            ingest::ingest_copy_session,
            ingest::ingest_stage_sources,
            ingest::decisions::ingest_edit_media,
            ingest::decisions::ingest_file_review,
            ingest::decisions::ingest_reclassify,
            ingest::ingest_stop,
            ingest::ingest_eject_source,
            ingest::ingest_save,
            ingest::ingest_delete_collected,
            ingest::ingest_file,
            ingest::ingest_file_ids,
            ingest::ingest_copy_project_media,
            takehome::takehome_prepare,
            takehome::takehome_validate,
            takehome::takehome_status,
            takehome::takehome_update,
            takehome::takehome_return_preview,
            takehome::takehome_return_apply,
            takehome::takehome_archive_list,
            takehome::takehome_archive_restore,
            ingest::ingest_lease_status,
            ingest::ingest_recover_stale_lease,
            ingest::ingest_source_availability,
            ingest::ingest_preview_filing,
            workspace_discover,
            default_workspace_root,
            workspace_starter,
            workspace_packs,
            workspace_register_project,
            workspace_save,
            workspace_history,
            workspace_read_recovery,
            workspace_import_read,
            workspace_export,
            workspace_restore,
            list_project_roots,
            list_addable_workspace_projects,
            add_workspace_project,
            remove_workspace_project,
            delete_workspace_project_folder,
            get_project_show_catalog,
            create_project_folder,
            create_mariya_meets_season,
            list_mariya_meets_seasons,
            scan_project_root,
            scan_approval_progress,
            thumbnail::thumbnail_editor,
            promote_latest_export,
            list_client_clips,
            publish_client_clips,
            unpublish_final,
            migrate_project_finals,
            set_watch_root,
            create_client,
            list_addable_project_clients,
            add_existing_project_client,
            edit_project::create_client_edit_project,
            premiere_templates::get_premiere_templates_location,
            premiere_templates::set_premiere_templates_location,
            premiere_templates::upload_premiere_template,
            camera_sync::sync_camera_recordings,
            camera_sync::cache_camera_sync_waveforms,
            camera_sync::score_camera_sync_anchors,
            camera_sync::load_client_sync_timeline,
            set_client_identity,
            override_company_name,
            add_client_person,
            edit_client_person,
            request_approval_identity_refresh,
            set_client_huddle_template,
            set_client_sponsored,
            set_client_pinned,
            file_locations::open_folder,
            file_locations::open_file_location,
            project_has_sort_logs,
            fix_client,
            sort_files,
            append_debug_log,
            clear_debug_log,
            undo_batch,
            frameio::frameio_start_auth,
            frameio::frameio_finish_auth,
            frameio::frameio_cancel_auth,
            frameio::frameio_open_external_url,
            frameio::frameio_list_accounts,
            frameio::frameio_get_storage,
            frameio::frameio_list_projects,
            frameio::frameio_upload,
            frameio::frameio_remove_upload,
            restream::restream_start_auth,
            restream::restream_finish_auth,
            restream::restream_cancel_auth,
            restream::restream_disconnect,
            restream::restream_connection_status,
            restream::restream_create_studio,
            restream::restream_get_studio,
            restream::restream_list_event_recordings,
            restream::restream_download_recording,
            restream::restream_list_studios,
            restream::restream_client_sessions,
            restream::restream_associate_session,
            restream::restream_delete_studio,
            studio_mail::studio_mail_status,
            studio_mail::studio_mail_save_credentials,
            studio_mail::studio_mail_recipients,
            studio_mail::studio_mail_save_recipients,
            studio_mail::studio_mail_send_link
        ])
        .manage(Arc::new(Mutex::new(WatchState {
            project: None,
            watcher: None,
            stop_tx: None,
            thread: None,
        })))
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                audio::shutdown(app);
                render_pool::shutdown();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    #[test]
    fn identity_can_add_people_and_companies_later_without_renaming() {
        let temp=tempfile::tempdir().unwrap();let client=temp.path().join("Original_EXHIBITOR");fs::create_dir(&client).unwrap();
        let manifest=client.join(".pepper-client.json");fs::write(&manifest,br#"{"sponsored":true,"custom":"keep"}"#).unwrap();
        let mut identity=ClientIdentity{companies:vec![IdentityCompany{id:"a".into(),name:"Playtech".into()}],people:vec![]};
        tauri::async_runtime::block_on(set_client_identity(client.to_string_lossy().into_owned(),identity.clone())).unwrap();
        identity.companies.push(IdentityCompany{id:"b".into(),name:"Pragmatic Play".into()});
        identity.people.push(IdentityPerson{id:"john".into(),name:"John Smith".into(),title:"CEO".into(),company_id:"a".into()});
        tauri::async_runtime::block_on(set_client_identity(client.to_string_lossy().into_owned(),identity)).unwrap();
        let scanned=scan_client_folders("Original_EXHIBITOR",&client);assert_eq!(scanned.name,"Original_EXHIBITOR");
        assert_eq!(scanned.identity.unwrap().companies.len(),2);
        let saved:serde_json::Value=serde_json::from_slice(&fs::read(&manifest).unwrap()).unwrap();
        assert_eq!(saved["custom"],"keep");assert_eq!(saved["sponsored"],true);
    }

    #[test]
    fn identity_rejects_unknown_company_and_preserves_invalid_manifest() {
        let temp=tempfile::tempdir().unwrap();let client=temp.path();let path=client.join(".pepper-client.json");fs::write(&path,b"broken").unwrap();
        let mut identity=ClientIdentity{companies:vec![IdentityCompany{id:"a".into(),name:"Playtech".into()}],people:vec![]};
        assert!(tauri::async_runtime::block_on(set_client_identity(client.to_string_lossy().into_owned(),identity.clone())).is_err());
        assert_eq!(fs::read(path).unwrap(),b"broken");assert!(!client.join(".pepper-client-metadata.lock").exists());
        identity.people.push(IdentityPerson{id:"john".into(),name:"John".into(),title:"".into(),company_id:"missing".into()});
        assert!(identity.validate().is_err());
    }


    #[test]
    fn inline_person_edit_preserves_other_additions_and_rejects_stale_changes() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().to_string_lossy().into_owned();
        let original = IdentityPerson {id:"1".into(),company_id:"a".into(),name:"Alex".into(),title:"Director".into()};
        let draft = ClientIdentity {companies:vec![
            IdentityCompany{id:"a".into(),name:"WorldGaming".into()},
            IdentityCompany{id:"b".into(),name:"Partner".into()}], people:vec![original.clone()]};
        tauri::async_runtime::block_on(set_client_identity(path.clone(),draft.clone())).unwrap();
        let other = IdentityPerson {id:"2".into(),name:"Sam".into(),..original.clone()};
        tauri::async_runtime::block_on(add_client_person(path.clone(),draft.clone(),other.clone())).unwrap();
        let changed = IdentityPerson {name:"Alex Smith".into(),title:String::new(),company_id:"b".into(),..original.clone()};
        let edit = || tauri::async_runtime::block_on(edit_client_person(path.clone(),draft.clone(),changed.clone(),original.clone()));
        assert_eq!(edit().unwrap().people,vec![changed.clone(),other.clone()]);
        assert!(edit().is_err());
        assert_eq!(scan_client_folders("Client_HUDDLE",temp.path()).identity.unwrap().people,vec![changed,other]);
    }

    #[test]
    fn inline_people_append_to_latest_identity_and_enforce_limit() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().to_string_lossy().into_owned();
        let draft = ClientIdentity { companies: vec![IdentityCompany { id:"a".into(), name:"WorldGaming".into() }], people:vec![] };
        let add = |n:usize| tauri::async_runtime::block_on(add_client_person(path.clone(), draft.clone(),
            IdentityPerson {id:n.to_string(),company_id:"a".into(),name:format!("Person {n}"),title:String::new()}));
        for n in 1..=4 { assert_eq!(add(n).unwrap().people.len(), n); }
        assert!(add(5).is_err());
        let saved = scan_client_folders("WorldGaming_HUDDLE",temp.path()).identity.unwrap();
        assert_eq!(saved.people.len(),4);
        assert_eq!(saved.people[0].name,"Person 1");
    }

    #[test]
    fn numbered_videos_and_legacy_company_override_keep_paths_and_people() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("Remote");
        fs::create_dir(&project).unwrap();
        let create = || create_client_sync(project.to_string_lossy().into_owned(), "WorldGaming_SOCIAL".into(), "SOCIAL".into(), None, None).unwrap();
        create();
        create();
        let second = project.join("WorldGaming_02_SOCIAL");
        let scan = scan_client_folders("WorldGaming_02_SOCIAL",&second);
        assert_eq!(scan.video_number,Some(2));
        assert_eq!(scan.identity.unwrap().companies[0].name,"WorldGaming");
        fs::remove_dir_all(second).unwrap();
        let legacy = project.join("WorldGaming_Mallory_SOCIAL");
        fs::create_dir(&legacy).unwrap();
        fs::write(legacy.join(".pepper-client.json"),br#"{"sponsored":true,"identity":{"companies":[{"id":"a","name":"WorldGaming Mallory"}],"people":[{"id":"p","company_id":"a","name":"Mallory"}]}}"#).unwrap();
        let draft = ClientIdentity {companies:vec![IdentityCompany{id:"a".into(),name:"WorldGaming".into()}],people:vec![]};
        tauri::async_runtime::block_on(override_company_name(legacy.to_string_lossy().into_owned(),draft)).unwrap();
        let updated = scan_client_folders("WorldGaming_Mallory_SOCIAL",&legacy);
        assert_eq!(updated.video_number,Some(3));
        assert!(updated.sponsored);
        let identity = updated.identity.unwrap();
        assert_eq!(identity.companies[0].name,"WorldGaming");
        assert_eq!(identity.people[0].name,"Mallory");
        create();
        assert!(project.join("WorldGaming_04_SOCIAL").is_dir());
        assert!(project.join("WorldGaming_SOCIAL").is_dir());
    }

    #[test]
    fn sponsored_client_creation_and_later_changes_keep_shared_metadata() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("1_Event");
        fs::create_dir(&project).unwrap();
        create_client_with_resources(project.to_string_lossy().into_owned(), "Example_SOCIAL".into(), "SOCIAL".into(), None, None, HashMap::new(), true).unwrap();
        let client = project.join("Example_SOCIAL");
        assert!(scan_client_folders("Example_SOCIAL", &client).sponsored);
        let path = client.join(".pepper-client.json");
        let mut metadata: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        metadata["future_setting"] = serde_json::json!({"keep": true});
        fs::write(&path, serde_json::to_vec(&metadata).unwrap()).unwrap();
        set_client_sponsored_sync(client.to_string_lossy().into_owned(), false).unwrap();
        metadata["sponsored"] = serde_json::json!(false);
        let mut saved: serde_json::Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
        let updated = saved.as_object_mut().unwrap().remove("details_updated_ms").unwrap();
        assert!(updated.as_u64().unwrap() > 0);
        assert_eq!(saved, metadata);
        assert!(!scan_client_folders("Example_SOCIAL", &client).sponsored);
    }

    #[test]
    fn production_activity_refreshes_the_client_after_premiere_replaces_a_project() {
        use notify::{EventKind, event::{ModifyKind, RenameMode}};
        let root = tempfile::tempdir().unwrap();
        let client = root.path().join("Client_HUDDLE");
        let cuts = client.join("02_EDIT/Cuts");
        fs::create_dir_all(&cuts).unwrap();
        let temp = cuts.join("save.tmp");
        let project = cuts.join("Main.prproj");
        fs::write(&temp, b"updated").unwrap();
        fs::rename(&temp, &project).unwrap();
        let event = Event::new(EventKind::Modify(ModifyKind::Name(RenameMode::Both)))
            .add_path(temp).add_path(project.clone());
        assert_eq!(affected_clients(&event, root.path()),
            (false, HashSet::from(["Client_HUDDLE".to_owned()])));
        let saved = fs::metadata(project).unwrap().modified().unwrap()
            .duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64;
        assert_eq!(client_files::production_activity(&client).0, Some(saved));
    }

    #[test]
    fn notes_watcher_handles_atomic_replace_and_delete_without_a_rescan() {
        use notify::{EventKind, event::{ModifyKind, RenameMode, RemoveKind}};
        let root = tempfile::tempdir().unwrap();
        let client = root.path().join("Season 1").join("Client A");
        let path = client.join(client_files::EDIT_NOTES_FILE);
        let rename = Event::new(EventKind::Modify(ModifyKind::Name(RenameMode::Both)))
            .add_path(client.join(".pepper-edit-notes-id.tmp"));
        assert_eq!(changed_notes_client(&rename), None);
        let rename = rename.add_path(path.clone());
        assert_eq!(changed_notes_client(&rename), Some("Client A"));
        let delete = Event::new(EventKind::Remove(RemoveKind::File)).add_path(path);
        assert_eq!(changed_notes_client(&delete), Some("Client A"));
        assert_eq!(affected_clients(&delete, root.path()), (false, HashSet::new()));
    }

    #[test]
    fn sponsored_flag_overrides_legacy_name_and_refreshes_other_devices() {
        let temp = tempfile::tempdir().unwrap();
        let client = temp.path().join("Example_SPONSORED_HUDDLE");
        fs::create_dir(&client).unwrap();
        assert!(scan_client_folders("Example_SPONSORED_HUDDLE", &client).sponsored);
        set_client_sponsored_sync(client.to_string_lossy().into_owned(), false).unwrap();
        assert!(!scan_client_folders("Example_SPONSORED_HUDDLE", &client).sponsored);
        set_client_sponsored_sync(client.to_string_lossy().into_owned(), true).unwrap();
        assert!(scan_client_folders("Example_SPONSORED_HUDDLE", &client).sponsored);
        let event = Event::new(notify::EventKind::Any).add_path(client.join(".pepper-client.json"));
        assert!(affected_clients(&event, temp.path()).1.contains("Example_SPONSORED_HUDDLE"));
    }

    #[test]
    fn shared_pins_preserve_metadata_and_respect_existing_unpins() {
        let temp = tempfile::tempdir().unwrap();
        let client = temp.path().join("Example_HUDDLE");
        fs::create_dir(&client).unwrap();
        let path = client.join(".pepper-client.json");
        fs::write(&path, br#"{"sponsored":true,"custom":"preserve"}"#).unwrap();
        fs::File::options().write(true).open(&path).unwrap()
            .set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000)).unwrap();
        let client_path = client.to_string_lossy().into_owned();
        let details = || scan_client_folders("Example_HUDDLE", &client).export_status.details_ms;
        let initial = details().unwrap();
        assert!(!scan_client_folders("Example_HUDDLE", &client).pinned);
        set_client_flag_sync(client_path.clone(), "pinned", true, true).unwrap();
        assert!(scan_client_folders("Example_HUDDLE", &client).pinned);
        assert_eq!(details(), Some(initial));
        set_client_sponsored_sync(client_path.clone(), false).unwrap();
        let updated = details().unwrap();
        assert!(updated > initial);
        assert!(scan_client_folders("Example_HUDDLE", &client).pinned);
        set_client_flag_sync(client_path.clone(), "pinned", false, false).unwrap();
        set_client_flag_sync(client_path.clone(), "pinned", true, true).unwrap();
        assert!(!scan_client_folders("Example_HUDDLE", &client).pinned);
        let metadata: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(metadata["custom"], "preserve");
        assert_eq!(details(), Some(updated));
        fs::write(&path, br#"{"pinned":false}"#).unwrap();
        assert_eq!(details(), None);
        set_client_flag_sync(client_path.clone(), "pinned", true, false).unwrap();
        assert_eq!(details(), None);
        let event = Event::new(notify::EventKind::Any).add_path(path.clone());
        assert!(affected_clients(&event, temp.path()).1.contains("Example_HUDDLE"));
        fs::write(client.join(".pepper-client-metadata.lock"), b"other writer").unwrap();
        assert!(set_client_flag_sync(client_path.clone(), "pinned", true, false).is_err());
        fs::remove_file(client.join(".pepper-client-metadata.lock")).unwrap();
        fs::write(&path, b"broken").unwrap();
        assert!(set_client_flag_sync(client_path, "pinned", true, false).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"broken");
    }

    #[test]
    fn sponsored_updates_leave_invalid_or_locked_metadata_untouched() {
        let temp = tempfile::tempdir().unwrap();
        let client = temp.path();
        let path = client.join(".pepper-client.json");
        for bytes in [b"broken".as_slice(), b"[]".as_slice()] {
            fs::write(&path, bytes).unwrap();
            assert!(set_client_sponsored_sync(client.to_string_lossy().into_owned(), true).is_err());
            assert_eq!(fs::read(&path).unwrap(), bytes);
            assert!(!client.join(".pepper-client-metadata.lock").exists());
        }
        fs::write(&path, b"{}").unwrap();
        fs::write(client.join(".pepper-client-metadata.lock"), b"other writer").unwrap();
        assert!(set_client_sponsored_sync(client.to_string_lossy().into_owned(), true).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"{}");
    }

    #[test]
    fn legacy_huddle_can_be_marked_video_call_in_shared_metadata() {
        let temp=tempfile::tempdir().unwrap();
        let client=temp.path().join("Interview_HUDDLE");fs::create_dir(&client).unwrap();
        set_client_huddle_template_sync(client.to_string_lossy().into_owned(),"VIDEO_CALL".into()).unwrap();
        let metadata:serde_json::Value=serde_json::from_slice(&fs::read(client.join(".pepper-client.json")).unwrap()).unwrap();
        assert_eq!(metadata["client_type"],"HUDDLE");
        assert_eq!(metadata["huddle_template"],"VIDEO_CALL");
    }

    #[test]
    fn interview_type_marking_rejects_non_huddle_clients() {
        let temp=tempfile::tempdir().unwrap();
        let client=temp.path().join("Other_PRODUCT");fs::create_dir(&client).unwrap();
        assert!(set_client_huddle_template_sync(client.to_string_lossy().into_owned(),"VIDEO_CALL".into()).is_err());
    }

    #[test]
    fn mariya_clients_use_selected_season_and_default_to_latest() {
        let temp = test_dir("mariya-seasons");
        let root = temp.join("8_Mariya Meets");
        for name in ["SEASON 1", "SEASON 2", "SEASON 10", "XX ASSETS"] {
            fs::create_dir_all(root.join(name)).unwrap();
        }
        fs::write(root.join("SEASON 99"), b"not a directory").unwrap();
        let root_string = root.to_string_lossy().to_string();
        assert_eq!(list_mariya_meets_seasons_sync(root_string.clone()).unwrap(), vec!["SEASON 10", "SEASON 2", "SEASON 1"]);
        create_client_sync(root_string.clone(), "Guest_MARIYAMEETS".into(), "MARIYAMEETS".into(), None, Some("SEASON 1".into())).unwrap();
        assert!(root.join("SEASON 1/Guest_MARIYAMEETS/02_EDIT").is_dir());
        assert!(!root.join("SEASON 10/Guest_MARIYAMEETS").exists());
        create_client_sync(root_string.clone(), "Latest_MARIYAMEETS".into(), "MARIYAMEETS".into(), None, None).unwrap();
        assert!(root.join("SEASON 10/Latest_MARIYAMEETS/03_EXPORTS/CLIPS").is_dir());
        assert!(root.join("SEASON 10/Latest_MARIYAMEETS").is_dir());
        for invalid in ["SEASON 3", "../SEASON 1", "XX ASSETS"] {
            assert!(create_client_sync(root_string.clone(), "Invalid_MARIYAMEETS".into(), "MARIYAMEETS".into(), None, Some(invalid.into())).is_err());
        }
        assert!(!root.join("SEASON 3").exists());
        assert!(create_client_sync(root_string, "Other_SOCIAL".into(), "SOCIAL".into(), None, Some("SEASON 1".into())).is_err());
        assert!(list_mariya_meets_seasons_sync(temp.to_string_lossy().to_string()).is_err());
        fs::remove_dir_all(temp).unwrap();
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn explorer_paths_preserve_drives_and_network_shares() {
        assert_eq!(file_locations::shell_folder_path(Path::new(r"Z:\The Huddle\Client\01_MEDIA/030_AUDIO_CLEAN")), r"Z:\The Huddle\Client\01_MEDIA\030_AUDIO_CLEAN");
        assert_eq!(file_locations::shell_folder_path(Path::new(r"\\NASPLUS\Vault/Client")), r"\\NASPLUS\Vault\Client");
        assert_eq!(file_locations::shell_folder_path(Path::new(r"\\?\Z:\The Huddle/Client")), r"Z:\The Huddle\Client");
        assert_eq!(file_locations::shell_folder_path(Path::new(r"\\?\UNC\NASPLUS\Vault/Client")), r"\\NASPLUS\Vault\Client");
    }

    fn test_dir(label: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "project_sorter_{label}_{}_{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        fs::create_dir_all(&path).unwrap();
        path
    }

    fn mark_review_ready(exports: &Path, filename: &str) {
        let stem = Path::new(filename).file_stem().unwrap().to_string_lossy();
        let approval = exports.join("APPROVAL");
        fs::create_dir_all(&approval).unwrap();
        fs::write(approval.join(format!("{stem}_APPROVAL_1080p_WM_TC.mp4")), b"review copy").unwrap();
    }

    #[test]
    fn destination_mapping() {
        assert_eq!(
            destination_for_mode("VIDEO PROXY"),
            Some("01_MEDIA/010_VIDEO_PROXY")
        );
        assert_eq!(
            destination_for_mode("APPROVAL EXPORTS"),
            Some("03_EXPORTS/APPROVAL")
        );
        assert_eq!(destination_for_mode("UNKNOWN"), None);
    }

    #[test]
    fn versioned_stem_accepts_underscore_and_space_version_markers() {
        assert_eq!(versioned_stem("Spotlight_V2").unwrap(), ("Spotlight".to_string(), Some(2)));
        assert_eq!(versioned_stem("SPAYZ.IO_EXHIBITOR SPOTLIGHT V3").unwrap(), ("SPAYZ.IO_EXHIBITOR SPOTLIGHT".to_string(), Some(3)));
    }

    #[test]
    fn collision_naming() {
        let temp_dir = std::env::temp_dir().join("project_sorter_collision_test");
        let _ = fs::remove_dir_all(&temp_dir);
        fs::create_dir_all(&temp_dir).unwrap();

        let existing = temp_dir.join("clip.mov");
        fs::write(&existing, "test").unwrap();

        let mut reserved = HashSet::new();
        let dest1 = unique_destination_path(&temp_dir, "clip.mov", &mut reserved);
        assert_eq!(
            dest1.file_name().and_then(|n| n.to_str()).unwrap(),
            "clip__2.mov"
        );

        let dest2 = unique_destination_path(&temp_dir, "clip.mov", &mut reserved);
        assert_eq!(
            dest2.file_name().and_then(|n| n.to_str()).unwrap(),
            "clip__3.mov"
        );

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn client_project_filename_uses_client_name_without_type() {
        assert_eq!(
            client_project_filename("DIGITAIN_EXHIBITOR"),
            "DIGITAIN.prproj"
        );
        assert_eq!(
            client_project_filename("THE_BIG_SHOW_PRODUCT"),
            "THE_BIG_SHOW.prproj"
        );
        assert_eq!(client_project_filename("DIGITAIN"), "DIGITAIN.prproj");
    }

    #[test]
    fn adobe_intermediate_keeps_next_version_pending_without_export_conflict() {
        let client = test_dir("adobe-export");
        let exports = client.join("03_EXPORTS");
        let pending = exports.join("APPROVAL/PENDING");
        fs::create_dir_all(&pending).unwrap();
        fs::write(pending.join("LT_GAME_PRODUCT_V4.mp4"), b"clean v4").unwrap();
        fs::write(exports.join("APPROVAL/LT_GAME_PRODUCT_V4_APPROVAL_1080p_WM_TC.mp4"), b"review v4").unwrap();
        let intermediate = exports.join("Product Spotlight.5596.28796.m4v");
        fs::write(&intermediate, b"unfinished video").unwrap();
        fs::write(exports.join("Product Spotlight.5596.28796.aac"), b"audio").unwrap();
        // Paused Adobe exports can leave unchanged intermediates beyond the
        // ordinary ten-minute source candidate window.
        fs::OpenOptions::new().write(true).open(&intermediate).unwrap().set_modified(
            std::time::SystemTime::now() - Duration::from_secs(1800)
        ).unwrap();

        let status = scan_export_status(&client);
        assert!(status.issue.is_none(), "{:?}", status.issue);
        assert_eq!(status.latest_version, Some(4));
        assert_eq!(status.versions.len(), 1);
        assert!(status.approval_in_progress);
        assert_eq!(status.approval_progress_version, Some(5));
        let progress = approval_progress_for_client("LT_GAME_PRODUCT", &client).unwrap();
        assert_eq!(progress.pending_version, Some(5));
        assert_eq!(progress.phase.as_deref(), Some("Clean export in progress"));

        // The approval history remains authoritative if the clean source has
        // moved away, or its scan fails during the export handoff.
        fs::remove_file(pending.join("LT_GAME_PRODUCT_V4.mp4")).unwrap();
        assert_eq!(scan_export_status(&client).approval_progress_version, Some(5));
        assert_eq!(approval_progress_for_client("LT_GAME_PRODUCT", &client).unwrap().pending_version, Some(5));

        fs::remove_file(intermediate).unwrap();
        assert!(!scan_export_status(&client).approval_in_progress);
        assert!(approval_progress_for_client("LT_GAME_PRODUCT", &client).is_none());
        // After Adobe muxes the temporary streams into an unnumbered MP4,
        // that source must stay V5 rather than resetting to V1.
        let raw_export = exports.join("Product Spotlight.mp4");
        fs::write(&raw_export, b"new export").unwrap();
        assert_eq!(approval_progress_for_client("LT_GAME_PRODUCT", &client).unwrap().pending_version, Some(5));
        fs::File::options().write(true).open(&raw_export).unwrap().set_modified(
            std::time::SystemTime::now() - Duration::from_secs(1800)
        ).unwrap();
        let waiting = approval_progress_for_client("LT_GAME_PRODUCT", &client).unwrap();
        assert_eq!(waiting.phase.as_deref(), Some("Waiting for approval"));
        assert_eq!(waiting.pending_version, Some(5));
        assert!(scan_export_status(&client).approval_in_progress);
        fs::remove_file(raw_export).unwrap();
        assert!(approval_progress_for_client("LT_GAME_PRODUCT", &client).is_none());
        // Genuine standalone M4V deliverables must still be accepted.
        fs::write(exports.join("Product Spotlight.m4v"), b"standalone").unwrap();
        assert_eq!(scan_video_versions_in(&exports, &exports).unwrap().len(), 1);
        fs::remove_dir_all(client).unwrap();
    }

    #[test]
    fn scans_versions_and_ignores_non_video_files() {
        let directory = test_dir("versions");
        fs::write(directory.join("Spotlight_V2.mp4"), b"v2").unwrap();
        fs::write(directory.join("Spotlight_V1.MOV"), b"v1").unwrap();
        fs::write(directory.join("thumbnail.jpg"), b"still").unwrap();
        mark_review_ready(&directory, "Spotlight_V1.MOV");
        mark_review_ready(&directory, "Spotlight_V2.mp4");
        let versions = scan_video_versions(&directory).unwrap();
        assert_eq!(
            versions.iter().map(|item| item.version).collect::<Vec<_>>(),
            vec![1, 2]
        );
        assert_eq!(versions.last().unwrap().filename, "Spotlight_V2.mp4");
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn original_unversioned_export_remains_v1_when_numbered_versions_are_added() {
        let directory = test_dir("unversioned");
        fs::write(directory.join("Spotlight.mp4"), b"v1").unwrap();
        mark_review_ready(&directory, "Spotlight.mp4");
        assert_eq!(scan_video_versions(&directory).unwrap()[0].version, 1);
        fs::write(directory.join("Spotlight_V2.mp4"), b"v2").unwrap();
        mark_review_ready(&directory, "Spotlight_V2.mp4");
        // An established original is not a new export in the watcher handoff window.
        filetime::set_file_mtime(directory.join("Spotlight.mp4"), filetime::FileTime::from_system_time(
            std::time::SystemTime::now() - UNVERSIONED_EXPORT_HANDOFF_WINDOW - std::time::Duration::from_secs(1)
        )).unwrap();
        assert_eq!(scan_video_versions(&directory).unwrap().iter().map(|file| file.version).collect::<Vec<_>>(), vec![1, 2]);
        fs::write(directory.join("Spotlight_V1.mp4"), b"duplicate").unwrap();
        mark_review_ready(&directory, "Spotlight_V1.mp4");
        assert!(scan_video_versions(&directory).unwrap_err().contains("Duplicate"));
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn nested_clips_are_excluded_from_main_export_versions() {
        let client = test_dir("clips-isolated-from-approval");
        let exports = client.join("03_EXPORTS");
        fs::create_dir_all(exports.join("CLIPS")).unwrap();
        fs::create_dir_all(exports.join("APPROVAL")).unwrap();
        fs::write(exports.join("Main_V2.mp4"), b"main").unwrap();
        fs::write(exports.join("APPROVAL/Main_V2_APPROVAL_1080p_WM_TC.mp4"), b"approved main").unwrap();
        fs::write(exports.join("CLIPS/Clip_V99.mp4"), b"clip").unwrap();
        fs::create_dir_all(client.join("03_EXPORTS/CLIPS")).unwrap();
        fs::write(client.join("03_EXPORTS/CLIPS/Clip.mp4"),b"preview").unwrap();
        fs::create_dir_all(exports.join("CLIPS/nested")).unwrap();
        fs::write(exports.join("CLIPS/nested/hidden.mp4"),b"hidden").unwrap();
        let listed=list_client_clips_sync(&client).unwrap();
        assert_eq!(listed.len(),2,"clip discovery should only include files directly in CLIPS");
        assert!(!listed.iter().any(|clip|clip.name=="hidden.mp4"),"nested clip files must not be discovered");
        let versions = scan_video_versions(&exports).unwrap();
        assert_eq!(versions.len(), 1);
        assert_eq!(versions[0].filename, "Main_V2.mp4");
    }

    #[test]
    fn empty_and_unavailable_clips_folders_have_distinct_results() {
        let client=test_dir("clip-folder-state");
        assert!(list_client_clips_sync(&client).unwrap_err().contains("Clips folder unavailable"));
        fs::create_dir_all(client.join("03_EXPORTS/CLIPS")).unwrap();
        assert!(list_client_clips_sync(&client).unwrap().is_empty());
    }

    #[test]
    fn legacy_client_without_clips_folder_remains_valid() {
        let root = test_dir("legacy-client-no-clips"); let client=root.join("Legacy");
        for dir in TEMPLATE_DIRS.iter().filter(|dir| !dir.ends_with("/CLIPS")) { fs::create_dir_all(client.join(dir)).unwrap(); }
        assert!(!client.join("03_EXPORTS/CLIPS").exists());
        let scanned = scan_client_folders("Legacy", &client);
        assert_eq!(scanned.status, "OK");
        assert!(!scanned.missing.iter().any(|value| value == "03_EXPORTS/CLIPS"));
        fix_client_sync(root.to_string_lossy().to_string(),"Legacy".into()).unwrap();
        assert!(client.join("03_EXPORTS/CLIPS").is_dir());
    }

    #[test]
    fn final_clips_folder_does_not_count_as_main_published_final() {
        let client=test_dir("nested-final-clips-isolation");
        let exports=client.join("03_EXPORTS");
        fs::create_dir_all(exports.join("APPROVAL")).unwrap();
        fs::write(exports.join("Main_V1.mp4"),b"main source").unwrap();
        fs::write(exports.join("APPROVAL/Main_V1_APPROVAL_1080p_WM_TC.mp4"),b"approved main").unwrap();
        fs::create_dir_all(client.join("04_FINAL/CLIPS")).unwrap();
        fs::write(client.join("04_FINAL/CLIPS/Main_FINAL.mp4"),b"published clip").unwrap();
        let status=scan_export_status(&client);
        assert!(status.final_filename.is_none());
        assert!(!status.final_current);
    }

    #[test]
    fn selected_clip_publish_preserves_source_and_archives_replacements() {
        let client=test_dir("publish-clip-archive");
        let source_dir=client.join("03_EXPORTS/CLIPS"); let final_dir=client.join("04_FINAL");
        fs::create_dir_all(&source_dir).unwrap(); fs::create_dir_all(&final_dir).unwrap();
        fs::write(final_dir.join("Client_FINAL.mp4"),b"main final").unwrap();
        fs::write(final_dir.join(FINAL_PROMOTION_RECORD),serde_json::json!({"final_filename":"Client_FINAL.mp4"}).to_string()).unwrap();
        let source=source_dir.join("portrait.mp4"); fs::write(&source,b"clip version one").unwrap();
        let meta=fs::metadata(&source).unwrap(); let modified_ms=meta.modified().unwrap().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis();
        let selection=ClipSelection{name:"portrait.mp4".into(),size:meta.len(),modified_ms,sha256:sha256_file(&source).unwrap()};
        assert!(publish_client_clips_sync(&client,std::slice::from_ref(&selection)).unwrap().contains("Published 1 clip"));
        assert_eq!(fs::read(&source).unwrap(),b"clip version one");
        assert_eq!(fs::read(final_dir.join("CLIPS/portrait.mp4")).unwrap(),b"clip version one");
        publish_client_clips_sync(&client,std::slice::from_ref(&selection)).unwrap();
        let archive=final_dir.join("_ARCHIVE/CLIPS");
        assert!(!archive.exists(),"current retry should not republish or archive the successful item");
        fs::write(&source,b"clip version two changed").unwrap();
        let changed=fs::metadata(&source).unwrap();
        let selection=ClipSelection{name:"portrait.mp4".into(),size:changed.len(),modified_ms:changed.modified().unwrap().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis(),sha256:sha256_file(&source).unwrap()};
        publish_client_clips_sync(&client,&[selection]).unwrap();
        assert_eq!(fs::read(final_dir.join("CLIPS/portrait.mp4")).unwrap(),b"clip version two changed");
        let archive_count=WalkDir::new(&archive).into_iter().filter_map(Result::ok).filter(|entry|entry.file_type().is_file()).count();
        assert_eq!(archive_count,1);
    }

    #[test]
    fn clip_publish_rejects_files_changed_after_confirmation() {
        let client=test_dir("changed-confirmed-clip");
        fs::create_dir_all(client.join("03_EXPORTS/CLIPS")).unwrap(); fs::create_dir_all(client.join("04_FINAL")).unwrap();
        fs::write(client.join("04_FINAL/Client_FINAL.mp4"),b"main").unwrap();
        fs::write(client.join("04_FINAL").join(FINAL_PROMOTION_RECORD),serde_json::json!({"final_filename":"Client_FINAL.mp4"}).to_string()).unwrap();
        let source=client.join("03_EXPORTS/CLIPS/changed.mp4"); fs::write(&source,b"before").unwrap();
        let meta=fs::metadata(&source).unwrap();
        let selection=ClipSelection{name:"changed.mp4".into(),size:meta.len(),modified_ms:meta.modified().unwrap().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis()+1,sha256:sha256_file(&source).unwrap()};
        let error=publish_client_clips_sync(&client,&[selection]).unwrap_err();
        assert!(error.contains("source changed since confirmation"));
        assert!(!client.join("04_FINAL/CLIPS/changed.mp4").exists());
    }

    #[test]
    fn malformed_versions_are_reported() {
        let directory = test_dir("malformed");
        fs::write(directory.join("Spotlight_Vlatest.mp4"), b"bad").unwrap();
        assert!(scan_video_versions(&directory)
            .unwrap_err()
            .contains("Malformed version"));
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn export_status_tracks_approval_and_final_version() {
        let client = test_dir("status");
        let exports = client.join("03_EXPORTS");
        let approval = exports.join("APPROVAL");
        let final_dir = client.join("04_FINAL");
        fs::create_dir_all(&approval).unwrap();
        fs::create_dir_all(&final_dir).unwrap();
        fs::write(exports.join("Spotlight_V1.mp4"), b"v1").unwrap();
        fs::write(exports.join("Spotlight_V2.mp4"), b"v2").unwrap();
        fs::write(
            approval.join("Spotlight_V2_APPROVAL_1080p_WM_TC.mp4"),
            b"review",
        )
        .unwrap();
        fs::write(final_dir.join("Spotlight_V1.mp4"), b"old final").unwrap();
        fs::create_dir_all(approval.join("JSON")).unwrap();
        let manifest = approval.join("JSON/Spotlight_V2_APPROVAL_1080p_WM_TC.mp4.review.json");
        fs::write(&manifest, br#"{"client":"Updated Company"}"#).unwrap();
        let status = scan_export_status(&client);
        assert_eq!(status.approval_company.as_deref(), Some("Updated Company"));
        assert_eq!(status.latest_version, Some(2));
        assert!(status.approval_ready);
        assert_eq!(status.final_version, Some(1));
        assert!(!status.final_current);
        fs::remove_dir_all(client).unwrap();
    }

    #[test]
    fn thumbnail_signal_only_follows_successful_eligible_publish() {
        let temp = test_dir("thumbnail");
        let root = temp.join("The Huddle/Production");
        let inbox = root.join(".pepper/render-pool/v1/thumbnail-inbox");
        fs::create_dir_all(&inbox).unwrap();
        let client = root.join("1_Remote/Example_HUDDLE");
        let pending = client.join("03_EXPORTS/APPROVAL/PENDING");
        fs::create_dir_all(&pending).unwrap();
        fs::write(pending.join("Example_V1.mp4"), b"source").unwrap();
        mark_review_ready(&client.join("03_EXPORTS"), "Example_V1.mp4");
        signal_thumbnail(&root.join("1_Remote/Example_SOCIAL")).unwrap();
        assert!(promote_latest_export_for_client(&client, Some("old.mp4")).is_err());
        assert_eq!(fs::read_dir(&inbox).unwrap().count(), 0);
        promote_latest_export_for_client(&client, Some("Example_V1.mp4")).unwrap();
        let signals: Vec<_> = fs::read_dir(&inbox).unwrap().collect();
        assert_eq!(signals.len(), 1);
        let signal = signals[0].as_ref().unwrap().path();
        assert_eq!(signal.extension().unwrap(), "json");
        assert_eq!(fs::read_to_string(signal).unwrap(), "1_Remote/Example_HUDDLE");
        assert!(client.join("04_FINAL/.pepper-final.json").is_file());
        fs::remove_dir_all(temp).unwrap();
    }

    #[test]
    fn pending_sources_are_detected_and_promoted_without_using_review_or_archived_videos() {
        let client = test_dir("pending-source");
        let exports = client.join("03_EXPORTS");
        let pending = exports.join("APPROVAL/PENDING");
        fs::create_dir_all(pending.join("_SUPERSEDED")).unwrap();
        fs::write(exports.join("Spotlight_V1.mp4"), b"first").unwrap();
        fs::write(pending.join("Spotlight_V3.mp4"), b"latest source").unwrap();
        fs::write(pending.join("_SUPERSEDED/Spotlight_V99.mp4"), b"archive").unwrap();
        fs::write(
            exports.join("APPROVAL/Spotlight_V3_APPROVAL_1080p_WM_TC.mp4"),
            b"watermarked",
        )
        .unwrap();
        fs::write(
            exports.join("Spotlight_V4_APPROVAL_1080p_WM_TC.mp4"),
            b"review",
        )
        .unwrap();

        let status = scan_export_status(&client);
        assert_eq!(status.latest_version, Some(3));
        assert!(status.approval_ready);
        assert!(status.issue.is_none());
        promote_latest_export_for_client(&client, None).unwrap();
        assert_eq!(
            fs::read(
                client
                    .join("04_FINAL")
                    .join(final_export_filename(&client, "Spotlight_V3.mp4").unwrap())
            )
            .unwrap(),
            b"latest source"
        );
        assert_eq!(
            fs::read(pending.join("Spotlight_V3.mp4")).unwrap(),
            b"latest source"
        );
        assert!(scan_export_status(&client).final_current);
        fs::remove_dir_all(client).unwrap();
    }

    #[test]
    fn duplicate_versions_across_export_and_pending_folders_are_ambiguous() {
        let client = test_dir("pending-duplicate");
        let exports = client.join("03_EXPORTS");
        fs::create_dir_all(exports.join("APPROVAL/PENDING")).unwrap();
        fs::write(exports.join("Spotlight_V2.mp4"), b"one").unwrap();
        fs::write(exports.join("APPROVAL/PENDING/Spotlight_V2.mp4"), b"two").unwrap();
        mark_review_ready(&client.join("03_EXPORTS"), "Spotlight_V2.mp4");
        assert!(scan_export_status(&client)
            .issue
            .unwrap()
            .contains("Duplicate"));
        assert!(promote_latest_export_for_client(&client, None).is_err());
        assert!(!client.join("04_FINAL").exists());
        fs::remove_dir_all(client).unwrap();
    }

    #[test]
    fn promotion_rejects_a_newer_export_than_the_one_confirmed() {
        let client = test_dir("changed-export");
        let exports = client.join("03_EXPORTS");
        fs::create_dir_all(&exports).unwrap();
        fs::write(exports.join("Spotlight_V2.mp4"), b"confirmed").unwrap();
        fs::write(exports.join("Spotlight_V3.mp4"), b"newer").unwrap();
        mark_review_ready(&client.join("03_EXPORTS"), "Spotlight_V3.mp4");
        mark_review_ready(&exports, "Spotlight_V2.mp4");
        let error =
            promote_latest_export_for_client(&client, Some("Spotlight_V2.mp4")).unwrap_err();
        assert!(error.contains("latest export changed"));
        assert!(!client.join("04_FINAL").exists());
        fs::remove_dir_all(client).unwrap();
    }

    #[test]
    fn legacy_final_is_visible_without_a_remaining_source_export() {
        let client = test_dir("legacy-final");
        fs::create_dir_all(client.join("04_FINAL")).unwrap();
        fs::write(client.join("04_FINAL/Spotlight_FINAL.mp4"), b"final").unwrap();
        let status = scan_export_status(&client);
        assert_eq!(status.final_version, None);
        assert_eq!(
            status.final_filename.as_deref(),
            Some("Spotlight_FINAL.mp4")
        );
        assert!(status.latest_filename.is_none());
        fs::create_dir_all(client.join("03_EXPORTS/APPROVAL/PENDING")).unwrap();
        fs::write(
            client.join("03_EXPORTS/APPROVAL/PENDING/Spotlight.mp4"),
            b"final",
        )
        .unwrap();
        mark_review_ready(&client.join("03_EXPORTS"), "Spotlight.mp4");
        assert!(scan_export_status(&client).final_current);
        fs::remove_dir_all(client).unwrap();
    }

    #[test]
    fn legacy_renamed_final_is_verified_against_source_versions() {
        let client = test_dir("legacy-versioned-source");
        let pending = client.join("03_EXPORTS/APPROVAL/PENDING");
        let final_dir = client.join("04_FINAL");
        fs::create_dir_all(&pending).unwrap();
        fs::create_dir_all(&final_dir).unwrap();
        let source = pending.join("EVENBETER_EXHIBITOR SPOTLIGHT_V3.mp4");
        let final_file = final_dir.join("EVENBETER_EXHIBITOR SPOTLIGHT_FINAL.mp4");
        fs::write(&source, b"version three").unwrap();
        fs::write(&final_file, b"version three").unwrap();
        mark_review_ready(&client.join("03_EXPORTS"), "EVENBETER_EXHIBITOR SPOTLIGHT_V3.mp4");
        let status = scan_export_status(&client);
        assert!(status.final_current);
        assert_eq!(status.final_version, Some(3));

        fs::write(
            pending.join("EVENBETER_EXHIBITOR SPOTLIGHT_V4.mp4"),
            b"new fourth version",
        )
        .unwrap();
        mark_review_ready(&client.join("03_EXPORTS"), "EVENBETER_EXHIBITOR SPOTLIGHT_V4.mp4");
        let status = scan_export_status(&client);
        assert!(!status.final_current);
        assert_eq!(status.final_version, Some(3));
        assert_eq!(status.latest_version, Some(4));

        fs::write(&final_file, b"a different final video").unwrap();
        let status = scan_export_status(&client);
        assert!(!status.final_current);
        assert_eq!(status.final_version, None);
        fs::remove_dir_all(client).unwrap();
    }

    #[test]
    fn canonical_final_keeps_version_tracking_and_archives_previous_delivery() {
        let root = test_dir("canonical-final");
        let client = root.join("CLIENT_TYPE");
        let exports = client.join("03_EXPORTS");
        let final_dir = client.join("04_FINAL");
        fs::create_dir_all(&exports).unwrap();
        fs::write(exports.join("Different_Source_Name_V2.MOV"), b"version two").unwrap();
        mark_review_ready(&client.join("03_EXPORTS"), "Different_Source_Name_V2.MOV");
        promote_latest_export_for_client(&client, None).unwrap();
        let final_file = final_dir.join("CLIENT_TYPE_FINAL.MOV");
        assert_eq!(fs::read(&final_file).unwrap(), b"version two");
        assert!(exports.join("Different_Source_Name_V2.MOV").exists());
        let status = scan_export_status(&client);
        assert_eq!(status.final_version, Some(2));
        assert_eq!(
            status.final_filename.as_deref(),
            Some("CLIENT_TYPE_FINAL.MOV")
        );
        assert!(status.final_current);

        fs::write(
            exports.join("Different_Source_Name_V3.MOV"),
            b"version three",
        )
        .unwrap();
        mark_review_ready(&exports, "Different_Source_Name_V3.MOV");
        let status = scan_export_status(&client);
        assert_eq!(status.final_version, Some(2));
        assert!(!status.final_current);
        promote_latest_export_for_client(&client, Some("Different_Source_Name_V3.MOV")).unwrap();
        assert_eq!(fs::read(&final_file).unwrap(), b"version three");
        let archive = fs::read_dir(final_dir.join("_ARCHIVE"))
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        assert_eq!(
            fs::read(archive.join("CLIENT_TYPE_FINAL.MOV")).unwrap(),
            b"version two"
        );
        let archived_record: FinalPromotionRecord =
            serde_json::from_slice(&fs::read(archive.join(FINAL_PROMOTION_RECORD)).unwrap())
                .unwrap();
        assert_eq!(archived_record.version, 2);

        fs::remove_dir_all(&exports).unwrap();
        assert_eq!(scan_export_status(&client).final_version, Some(3));
        fs::write(&final_file, b"externally replaced final").unwrap();
        assert_eq!(scan_export_status(&client).final_version, None);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn failed_version_record_publication_restores_previous_final() {
        let root = test_dir("record-rollback");
        let client = root.join("CLIENT_TYPE");
        let exports = client.join("03_EXPORTS");
        let final_dir = client.join("04_FINAL");
        fs::create_dir_all(&exports).unwrap();
        fs::create_dir_all(final_dir.join(FINAL_PROMOTION_RECORD)).unwrap();
        fs::write(exports.join("Source_V2.mp4"), b"new video").unwrap();
        fs::write(final_dir.join("CLIENT_TYPE_FINAL.mp4"), b"previous video").unwrap();
        mark_review_ready(&client.join("03_EXPORTS"), "Source_V2.mp4");
        assert!(promote_latest_export_for_client(&client, None)
            .unwrap_err()
            .contains("version record"));
        assert_eq!(
            fs::read(final_dir.join("CLIENT_TYPE_FINAL.mp4")).unwrap(),
            b"previous video"
        );
        assert_eq!(
            fs::read(exports.join("Source_V2.mp4")).unwrap(),
            b"new video"
        );
        assert_eq!(fs::read_dir(final_dir.join(".staging")).unwrap().count(), 0);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn promotion_archives_old_video_and_preserves_source_and_support_files() {
        let client = test_dir("promotion");
        let exports = client.join("03_EXPORTS");
        let final_dir = client.join("04_FINAL");
        fs::create_dir_all(&exports).unwrap();
        fs::create_dir_all(&final_dir).unwrap();
        fs::write(exports.join("Spotlight_V2.mp4"), b"new final video").unwrap();
        fs::write(final_dir.join("old-final.mp4"), b"old final video").unwrap();
        fs::write(final_dir.join("INFO.txt"), b"delivery notes").unwrap();

        mark_review_ready(&client.join("03_EXPORTS"), "Spotlight_V2.mp4");
        let message = promote_latest_export_for_client(&client, None).unwrap();
        assert!(message.contains("Spotlight_V2.mp4"));
        assert_eq!(
            fs::read(exports.join("Spotlight_V2.mp4")).unwrap(),
            b"new final video"
        );
        assert_eq!(
            fs::read(final_dir.join(final_export_filename(&client, "Spotlight_V2.mp4").unwrap()))
                .unwrap(),
            b"new final video"
        );
        assert_eq!(
            fs::read(final_dir.join("INFO.txt")).unwrap(),
            b"delivery notes"
        );
        let archived: Vec<PathBuf> = WalkDir::new(final_dir.join("_ARCHIVE"))
            .into_iter()
            .filter_map(Result::ok)
            .map(|entry| entry.into_path())
            .filter(|path| path.is_file())
            .collect();
        assert_eq!(archived.len(), 1);
        assert_eq!(archived[0].file_name().unwrap(), "old-final.mp4");
        fs::remove_dir_all(client).unwrap();
    }
}
