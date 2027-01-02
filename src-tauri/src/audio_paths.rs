//! Resolve frozen client routes, never accept a destination supplied by the webview.
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
};
type Result<T> = std::result::Result<T, String>;
fn err(e: impl ToString) -> String {
    e.to_string()
}
pub fn private(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    n.starts_with('.')
        || n.starts_with('~')
        || n.contains(".partial")
        || n.contains(".part.")
        || matches!(
            n.as_str(),
            "_archive" | "archive" | "_ingest" | "_staging" | "_logs"
        )
}
pub fn canonical(p: &Path) -> Result<PathBuf> {
    let full = p.canonicalize().map_err(|e| {
        format!(
            "{} is unavailable. Reconnect the drive and retry. {e}",
            p.display()
        )
    })?;
    #[cfg(windows)]
    return Ok(PathBuf::from(crate::file_locations::shell_folder_path(
        &full,
    )));
    #[cfg(not(windows))]
    Ok(full)
}

// Accept only a direct disk path or the network share behind its drive letter.
// A junction or symlink below that root must never redirect a client route.
fn safe(p: &Path) -> Result<PathBuf> {
    if !p.is_absolute()
        || p.components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err("Use an absolute audio path without parent references.".into());
    }
    let full = canonical(p)?;
    if full == p {
        return Ok(full);
    }
    let root = p.ancestors().last().ok_or("Missing drive root")?;
    if remote_drive(root) && canonical(root)?.join(p.strip_prefix(root).map_err(err)?) == full {
        return Ok(full);
    }
    Err("Use direct project paths without links or aliases.".into())
}

#[cfg(windows)]
fn drive_kind(p: &Path) -> u32 {
    use std::path::{Component, Prefix};
    use windows::{core::PCWSTR, Win32::Storage::FileSystem::GetDriveTypeW};
    match p.components().next() {
        Some(Component::Prefix(pre)) => match pre.kind() {
            Prefix::UNC(_, _) => 4,
            Prefix::Disk(letter) => {
                let drive = [letter as u16, 58, 92, 0];
                unsafe { GetDriveTypeW(PCWSTR(drive.as_ptr())) }
            }
            _ => 0,
        },
        _ => 0,
    }
}
#[cfg(not(windows))]
fn drive_kind(p: &Path) -> u32 {
    if !p.is_absolute() {
        return 0;
    }
    // 4 matches Windows DRIVE_REMOTE so NAS completion checks stay share-aware.
    if crate::premiere_health::is_network_path(p) {
        4
    } else {
        3
    }
}

fn remote_drive(p: &Path) -> bool {
    drive_kind(p) == 4
}

// The worker stores stable UNC paths. Only translate its UI copy back to the
// current workspace spelling so queue activity, jump and refresh match the rows.
#[derive(Clone, Debug)]
pub struct ProjectPaths {
    pub shared: PathBuf,
    pub display: PathBuf,
}
impl ProjectPaths {
    pub fn new(project: &Path) -> Result<Self> {
        if !matches!(drive_kind(project), 3 | 4) {
            return Err("Choose a NAS or fixed-drive project for audio.".into());
        }
        Ok(Self {
            shared: safe(project)?,
            display: project.into(),
        })
    }
    pub fn display_paths(&self, value: &mut Value) {
        if self.shared == self.display {
            return;
        }
        match value {
            Value::String(s) => {
                if let Ok(rel) = Path::new(s.as_str()).strip_prefix(&self.shared) {
                    *s = self.display.join(rel).to_string_lossy().into_owned();
                }
            }
            Value::Array(items) => items.iter_mut().for_each(|v| self.display_paths(v)),
            Value::Object(obj) => obj.values_mut().for_each(|v| self.display_paths(v)),
            _ => {}
        }
    }
}
pub struct Routes {
    pub paths: ProjectPaths,
    pub raw: PathBuf,
    pub clean: PathBuf,
    pub client: PathBuf,
}
impl Routes {
    pub fn resolve(project: &Path, client: &Path) -> Result<Self> {
        let paths = ProjectPaths::new(project)?;
        let project = paths.shared.as_path();
        if !client.starts_with(&paths.display) && !client.starts_with(project) {
            return Err("Choose a client in this project.".into());
        }
        let resolved_client = safe(client)?;
        let client = resolved_client.as_path();
        let rel = client
            .strip_prefix(project)
            .map_err(|_| "Choose a client in this project.")?;
        let parts = rel.iter().map(|v| v.to_string_lossy()).collect::<Vec<_>>();
        if !(parts.len() == 1
            || parts.len() == 2
                && parts[0].to_uppercase().starts_with("SEASON ")
                && crate::workspace::season_support_available(project)?)
            || parts.iter().any(|n| private(n) || n.starts_with("XX"))
        {
            return Err("Select one Pepper client.".into());
        }
        let meta = client.join(".pepper-client.json");
        let data: Value = match fs::read(&meta) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(err)?,
            Err(e)
                if e.kind() == std::io::ErrorKind::NotFound
                    && crate::REQUIRED_DIRS.iter().all(|p| client.join(p).is_dir()) =>
            {
                json!({})
            }
            _ => return Err("This folder is not an available Pepper client.".into()),
        };
        let saved = data.get("folder_destinations");
        let legacy = saved.is_none()
            || saved.is_some_and(|v| v.as_object().is_some_and(|m| m.is_empty()))
                && crate::workspace::load_for_project(project)?.is_none();
        let route = |key: &str, default: &str| -> Result<PathBuf> {
            let relative = crate::workspace::destination_for_client(client, key)?
                .or_else(|| legacy.then(|| default.to_owned()))
                .ok_or_else(|| format!("Enable {key} in this client's folder template first."))?;
            let p = crate::workspace::join_relative(client, &relative);
            if !p.starts_with(client)
                || p.strip_prefix(client)
                    .unwrap()
                    .iter()
                    .any(|a| private(&a.to_string_lossy()))
            {
                return Err("Unsafe audio folder.".into());
            }
            safe(&p)?;
            if !p.is_dir() {
                return Err(format!("Restore the {key} folder."));
            }
            Ok(p)
        };
        let raw = route("audio_raw", "01_MEDIA/040_AUDIO_RAW")?;
        let clean = route("audio_clean", "01_MEDIA/030_AUDIO_CLEAN")?;
        if raw.parent() != clean.parent() || raw == clean {
            return Err(
                "Raw and clean audio must be separate folders directly under the same parent."
                    .into(),
            );
        }
        for (key, default) in [
            ("music", "01_MEDIA/060_MUSIC"),
            ("video_raw", "01_MEDIA/020_VIDEO_RAW"),
            ("video_proxy", "01_MEDIA/010_VIDEO_PROXY"),
            ("stock", "01_MEDIA/090_STOCK"),
        ] {
            {
                let other = crate::workspace::destination_for_client(client, key)?
                    .unwrap_or_else(|| default.into());
                let p = crate::workspace::join_relative(client, &other);
                if [&raw, &clean]
                    .iter()
                    .any(|dir| dir.starts_with(&p) || p.starts_with(dir))
                {
                    return Err(format!(
                        "Audio folders overlap {key}. Check this client's template."
                    ));
                }
            }
        }
        Ok(Self {
            paths,
            raw,
            clean,
            client: client.into(),
        })
    }
    pub fn shared_path(&self, p: &Path) -> Result<PathBuf> {
        if p.starts_with(&self.paths.shared) {
            return Ok(p.to_owned());
        }
        let suffix = p
            .strip_prefix(&self.paths.display)
            .map_err(|_| "Choose a recording in this project.")?;
        let expected = self.paths.shared.join(suffix);
        if safe(p)? != expected {
            return Err("Project mapping changed. Reopen the project.".into());
        }
        Ok(expected)
    }
    pub fn source(&self, p: &Path) -> Result<&'static str> {
        let (kind, folder) = if p.starts_with(&self.raw) {
            ("raw", &self.raw)
        } else if p.parent() == Some(&self.clean) {
            ("clean", &self.clean)
        } else {
            return Err("Select raw or clean recordings from this client only.".into());
        };
        safe(p)?;
        if p.strip_prefix(folder)
            .unwrap()
            .iter()
            .any(|n| private(&n.to_string_lossy()))
            || !p.is_file()
            || fs::metadata(p).map_err(err)?.len() == 0
        {
            return Err("Select a completed recording outside staging and archives.".into());
        }
        Ok(kind)
    }
    pub fn waveform_media(&self, p: &Path) -> Result<()> {
        let client = safe(&self.client)?;
        let full = safe(p)?;
        if !full.starts_with(&client) {
            return Err("Choose a recording in this client.".into());
        }
        if full
            .strip_prefix(&client)
            .unwrap()
            .iter()
            .any(|n| private(&n.to_string_lossy()))
            || !full.is_file()
            || fs::metadata(&full).map_err(err)?.len() == 0
        {
            return Err("Select a completed recording outside staging and archives.".into());
        }
        Ok(())
    }
    pub fn completed(&self, path: &Path, kind: &str) -> Result<()> {
        // Read only. Never recover or mutate the import journal here.
        let manifest = self.paths.shared.join("_INGEST/state/manifest.json");
        let data = match fs::read(&manifest) {
            Ok(bytes) => bytes,
            Err(e)
                if e.kind() == std::io::ErrorKind::NotFound
                    && !manifest.with_extension("json.bak").exists() =>
            {
                return Ok(())
            }
            Err(e) => {
                return Err(format!(
                    "Check the import inventory before using this recording. {e}"
                ))
            }
        };
        let inventory: crate::ingest::Manifest = serde_json::from_slice(&data).map_err(err)?;
        for item in inventory.files {
            if !item.destinations.iter().any(|p| {
                let dest = Path::new(p);
                dest == path || dest.strip_prefix(&self.paths.display).is_ok_and(|rel| self.paths.shared.join(rel) == path)
                    // Another workstation may have filed the same project under a different letter.
                    || (remote_drive(&self.paths.shared) && path.strip_prefix(&self.paths.shared)
                        .is_ok_and(|rel| dest.ends_with(rel)))
            }) {
                continue;
            }
            if item.status != "Filed"
                || item.role
                    != if kind == "raw" {
                        "Raw audio"
                    } else {
                        "Clean audio"
                    }
                || item.size != fs::metadata(path).map_err(err)?.len()
                || !crate::audio_runtime::hash(path)?.eq_ignore_ascii_case(&item.sha256)
            {
                return Err("Finish organising and verifying this microphone recording before processing it.".into());
            }
        }
        Ok(())
    }
    pub fn request(&self, draft: &Value) -> Result<Value> {
        let mut tracks = Vec::new();
        for t in draft["tracks"].as_array().ok_or("Select recordings.")? {
            let path = PathBuf::from(
                t["path"]
                    .as_str()
                    .ok_or("Missing audio track")?
                    .replace('/', std::path::MAIN_SEPARATOR_STR),
            );
            let path = self.shared_path(&path)?;
            let kind = self.source(&path)?;
            self.completed(&path, kind)?;
            tracks.push(
                json!({"path":path,"kind":kind,"role":t["role"],"reprocess":t["reprocess"]==true}),
            );
        }
        let mut r = json!({"client":self.client.file_name().unwrap().to_string_lossy(),"root":self.raw.parent(),
        "raw_dir":self.raw.file_name().unwrap().to_string_lossy(),"clean_dir":self.clean.file_name().unwrap().to_string_lossy(),
        "tracks":tracks,"action":draft["action"],"group":draft["group"],"replace_sync":draft["replace_sync"]==true});
        if r["action"] != "sync" {
            r["profile"] = draft["profile"].clone();
            if let Some(wet) = draft.get("wet_percent") {
                if draft["profile"] != "dialogue_v31" || !matches!(wet.as_u64(), Some(1..=100)) {
                    return Err("Choose a Dialogue V3.1 mix from 1 to 100 percent.".into());
                }
                r["wet_percent"] = wet.clone();
            }
        }
        Ok(r)
    }
    pub fn probe(&self) -> Result<()> {
        // Probe before admission. Never touch a final name.
        let result = (|| -> std::io::Result<()> {
            let tmp = tempfile::Builder::new()
                .prefix(".audio-check-")
                .tempdir_in(&self.clean)?;
            let p = tmp.path().join("probe");
            fs::write(&p, b"audio")?;
            // The worker uses an SMB byte-range lock for the lifetime of a batch.
            // Confirm another handle cannot take that lock on this share.
            let open = || fs::OpenOptions::new().read(true).write(true).open(&p);
            let owner = open()?;
            owner.try_lock().map_err(std::io::Error::other)?;
            match open()?.try_lock() {
                Err(fs::TryLockError::WouldBlock) => {}
                Err(fs::TryLockError::Error(e)) => return Err(e),
                Ok(()) => return Err(std::io::Error::other("Shared file locking unavailable")),
            }
            drop(owner);
            let link = tmp.path().join("linked");
            fs::hard_link(&p, &link)?;
            fs::remove_file(&p)?;
            fs::rename(&link, &p)?;
            if fs::read(&p)? != b"audio" {
                return Err(std::io::Error::other("readback failed"));
            }
            tmp.close()
        })();
        result.map_err(|e| {
            format!("Cannot publish safely. Check free space, write access, file locking and hard links. {e}")
        })
    }
}

#[cfg(all(test, windows))]
#[path = "audio_paths_tests.rs"]
mod tests;

#[cfg(all(test, not(windows)))]
mod unix_tests {
    use super::*;

    #[test]
    fn macos_and_unix_project_paths_are_accepted() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        assert!(matches!(drive_kind(root), 3 | 4));
        assert!(ProjectPaths::new(root).is_ok());
        assert_eq!(drive_kind(Path::new("relative")), 0);
        assert!(ProjectPaths::new(Path::new("relative")).is_err());
    }

    #[test]
    fn local_volume_paths_are_fixed_drives_until_the_mount_is_network() {
        assert_eq!(drive_kind(Path::new("/Volumes/CallumDrive/Production")), 3);
        assert!(!crate::premiere_health::is_network_path(Path::new(
            "/Volumes/CallumDrive/Client/mic.wav"
        )));
        assert!(!crate::premiere_health::is_network_path(Path::new(
            "/Users/editor/Movies/clip.mp4"
        )));
        assert!(crate::premiere_health::is_network_path(Path::new(
            "/Network/Servers/nas/mic.wav"
        )));
    }
}
