//! Shared inventory of the current copy, independent of any workstation's draft.
use super::*;

#[derive(Serialize, Deserialize, Clone)]
pub struct CopySession {
    pub id: String,
    pub machine: String,
    #[serde(default)]
    pub local: bool,
    pub sources: Vec<serde_json::Value>,
}
fn machine() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "unknown".into())
}
fn key(path: &str) -> String {
    path.replace('\\', "/").trim_end_matches('/').to_lowercase()
}
fn contains(root: &str, path: &str) -> bool {
    let root = key(root);
    let path = key(path);
    path == root || path.starts_with(&(root + "/"))
}
pub(super) fn read_session(root: &Path) -> Result<Option<CopySession>, String> {
    match fs::read(root.join("_INGEST/state/copy-session.json")) {
        Ok(bytes) => {
            let mut session: CopySession =
                serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
            session.local = session.machine == machine();
            Ok(Some(session))
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

pub(super) fn publish_session(root: &Path, sources: &[String]) -> Result<(), String> {
    let plan = read_source_plan(root)?;
    let devices = crate::media_browser::ingest_source_devices();
    let mut inventory = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for selected in sources {
        let selected = Path::new(selected);
        let files: Vec<PathBuf> = if selected.is_dir() {
            walkdir::WalkDir::new(selected)
                .follow_links(false)
                .into_iter()
                .filter_entry(|e| {
                    !e.path().starts_with(root.join("_INGEST/state"))
                        && e.file_name().to_string_lossy() != ".pepper"
                })
                .filter_map(|e| e.ok())
                .filter(|e| e.file_type().is_file() && !is_ingest_temporary(e.path()))
                .map(|e| e.into_path())
                .collect()
        } else {
            vec![selected.to_path_buf()]
        };
        for path in files {
            let text = path.to_string_lossy().into_owned();
            if !seen.insert(key(&text)) {
                continue;
            }
            // Inventory is observational: a missing later source must not prevent
            // earlier files from committing. The transfer reports that error
            // when it reaches this source, preserving resumable batch behavior.
            let metadata = fs::metadata(&path).ok();
            let original = plan.sources.iter().find(|entry| {
                entry
                    .get("path")
                    .and_then(|v| v.as_str())
                    .is_some_and(|p| key(p) == key(&text))
            });
            let device = devices
                .iter()
                .filter(|(root, _, _)| contains(root, &text))
                .max_by_key(|(root, _, _)| root.len());
            let removable = device.is_some_and(|(_, _, removable)| *removable);
            let selection_root = original
                .and_then(|v| v.get("source_root"))
                .and_then(|v| v.as_str())
                .filter(|p| contains(p, &text));
            let fallback = if selected.is_dir() {
                selected
            } else {
                path.parent().unwrap_or(selected)
            }
            .to_string_lossy()
            .into_owned();
            let source_root = if removable {
                device.unwrap().0.clone()
            } else {
                selection_root.unwrap_or(&fallback).to_owned()
            };
            let source_label = if removable {
                device.unwrap().1.clone()
            } else {
                Path::new(&source_root)
                    .file_name()
                    .map(|s| s.to_string_lossy().into_owned())
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| source_root.clone())
            };
            let kind = crate::media_browser::media_kind(&path).unwrap_or("unknown");
            let default_role = match kind {
                "video" => "Full-resolution video",
                "audio" => "Raw audio",
                "image" => "Stills",
                _ => "Unclassified supporting file",
            };
            let role = original
                .and_then(|v| v.get("role"))
                .and_then(|v| v.as_str())
                .unwrap_or(default_role);
            inventory.push(serde_json::json!({
                "path":text,"name":path.file_name().unwrap_or_default().to_string_lossy(),"kind":kind,
                "size":metadata.as_ref().map_or(0,|m|m.len()),"modified":metadata.as_ref().and_then(|m|m.modified().ok()).and_then(timestamp_ns),"created":metadata.as_ref().and_then(|m|m.created().ok()).and_then(timestamp_ns),
                "role":role,"source_root":source_root,"source_label":source_label,"device_root":device.map(|d|d.0.clone()),"removable":removable,
            }));
        }
    }
    let session = CopySession {
        id: Uuid::new_v4().to_string(),
        machine: machine(),
        local: true,
        sources: inventory,
    };
    let path = root.join("_INGEST/state/copy-session.json");
    let temporary = path.with_extension(format!("{}.tmp", Uuid::new_v4()));
    let result = (|| {
        let mut file = fs::File::create(&temporary).map_err(|e| e.to_string())?;
        serde_json::to_writer(&mut file, &session).map_err(|e| e.to_string())?;
        file.sync_all().map_err(|e| e.to_string())?;
        drop(file);
        atomic_replace(&temporary, &path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result
}

// OS ejection must target this workstation's device, and only after every
// selected file on that volume has been durably verified in the manifest.
pub(super) fn ensure_can_eject(root: &Path, volume: &str) -> Result<(), String> {
    if contains(volume, &root.to_string_lossy()) {
        return Err("The project drive cannot be ejected.".into());
    }
    let active = root.join("_INGEST/state/collector.lock").exists();
    let Some(session) = read_session(root)? else {
        return if active {
            Err("Wait until copying has stopped before ejecting media.".into())
        } else {
            Ok(())
        };
    };
    if !session.local {
        return Err(format!("Eject this source on {}.", session.machine));
    }
    let matching: Vec<_> = session
        .sources
        .iter()
        .filter(|source| {
            source
                .get("path")
                .and_then(|v| v.as_str())
                .is_some_and(|p| contains(volume, p))
        })
        .collect();
    if matching.is_empty() {
        return Err("This device is not a source in the current import.".into());
    }
    let state = read_manifest(root)?;
    for source in matching {
        let path = source
            .get("path")
            .and_then(|v| v.as_str())
            .unwrap_or_default();
        let verified = state.files.iter().any(|file| {
            key(&file.source) == key(path)
                && matches!(file.status.as_str(), "Verified" | "Filed")
                && Some(file.size) == source.get("size").and_then(|v| v.as_u64())
                && file.source_modified.as_deref()
                    == source.get("modified").and_then(|v| v.as_str())
        });
        if !verified {
            return Err(
                "This source still has files waiting to copy. Finish copying it before ejecting."
                    .into(),
            );
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> (tempfile::TempDir, PathBuf, Vec<String>) {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("project");
        fs::create_dir(&root).unwrap();
        let mut paths = Vec::new();
        for card in ["Card A", "Card B"] {
            let folder = temp.path().join(card);
            fs::create_dir(&folder).unwrap();
            let path = folder.join("recording.wav");
            fs::write(&path, b"recorder media").unwrap();
            paths.push(path.to_string_lossy().into_owned());
        }
        (temp, root, paths)
    }
    #[test]
    fn queue_is_shared_before_any_file_is_copied() {
        let (_temp, root, paths) = fixture();
        let _collector = acquire_named_lease(&root, "collector.lock").unwrap();
        publish_session(&root, &paths).unwrap();
        let session = read_session(&root).unwrap().unwrap();
        assert_eq!(session.sources.len(), 2);
        assert!(session.local);
        assert_eq!(session.sources[0]["path"].as_str(), Some(paths[0].as_str()));
        assert!(session.sources[0]["modified"].is_string());
        assert!(session.sources[0]["source_root"].is_string());
        assert!(read_manifest(&root).unwrap().files.is_empty());
    }
    #[test]
    fn completed_source_can_eject_while_another_source_is_queued() {
        let (_temp, root, paths) = fixture();
        let copied =
            collect_sync(root.to_string_lossy().into_owned(), vec![paths[0].clone()]).unwrap();
        let _collector = acquire_named_lease(&root, "collector.lock").unwrap();
        publish_session(&root, &paths).unwrap();
        let first = Path::new(&paths[0]).parent().unwrap().to_string_lossy();
        let second = Path::new(&paths[1]).parent().unwrap().to_string_lossy();
        assert!(ensure_can_eject(&root, &first).is_ok());
        assert!(ensure_can_eject(&root, &second).is_err());
        assert_eq!(copied.files.len(), 1);
        assert!(Path::new(&paths[0]).exists());
        assert!(Path::new(&paths[1]).exists());
    }
    #[test]
    fn another_pcs_drive_letter_never_authorises_local_ejection() {
        let (_temp, root, paths) = fixture();
        let _collector = acquire_named_lease(&root, "collector.lock").unwrap();
        publish_session(&root, &paths).unwrap();
        let mut session = read_session(&root).unwrap().unwrap();
        session.machine = "another-workstation".into();
        fs::write(
            root.join("_INGEST/state/copy-session.json"),
            serde_json::to_vec(&session).unwrap(),
        )
        .unwrap();
        assert!(!read_session(&root).unwrap().unwrap().local);
        let error = ensure_can_eject(
            &root,
            &Path::new(&paths[0]).parent().unwrap().to_string_lossy(),
        )
        .unwrap_err();
        assert!(error.contains("another-workstation"));
    }
}
