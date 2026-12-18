use super::*;
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decisions_follow_verification_and_review_only_files_the_checked_batch() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("project");
        let project = root.to_string_lossy().into_owned();
        let client = root.join("Client/01_MEDIA");
        for dir in ["010_VIDEO_PROXY", "020_VIDEO_RAW", "090_STOCK"] {
            fs::create_dir_all(client.join(dir)).unwrap();
        }
        let source = temp.path().join("first.mp4");
        fs::write(
            &source,
            include_bytes!("../../tests/fixtures/recording.mp4"),
        )
        .unwrap();
        let meta = fs::metadata(&source).unwrap();
        let modified = timestamp_ns(meta.modified().unwrap()).unwrap();
        let target = || EditTarget {
            id: None,
            path: source.to_string_lossy().into_owned(),
            size: meta.len(),
            modified: Some(modified.clone()),
        };
        let assignment = || Assignment {
            paths: vec!["Client".into()],
            names: vec!["Client".into()],
        };
        tauri::async_runtime::block_on(ingest_stage_sources(
            project.clone(),
            "".into(),
            vec![json!({
                "path":source,"size":meta.len(),"modified":modified,"role":"Full-resolution video"
            })],
        ))
        .unwrap();
        let collector = acquire_named_lease(&root, "collector.lock").unwrap();
        let mut progress = Vec::new();
        edit_media(&root, vec![target()], None, Some(assignment()), false, |n| progress.push(n)).unwrap();
        assert_eq!(progress, vec![1]);
        edit_media(
            &root,
            vec![target()],
            Some("Proxy video".into()),
            None,
            false,
            |_| {},
        )
        .unwrap();
        drop(collector);
        let first = collect_sync(project.clone(), vec![target().path])
            .unwrap()
            .files
            .remove(0);
        assert_eq!(first.role, "Proxy video");
        assert_eq!(first.clients, ["Client"]);
        let review = preview_filing_sync(project.clone(), None).unwrap();
        edit_media(&root, vec![target()], Some("Stock".into()), None, false, |_| {}).unwrap();
        assert!(tauri::async_runtime::block_on(ingest_file_review(
            project.clone(),
            vec!["Client".into()],
            review,
            FilingChannel::new(|_| Ok(())),
        ))
        .is_err());
        let review = preview_filing_sync(project.clone(), None).unwrap();
        let second = temp.path().join("second.mp4");
        fs::copy(&source, &second).unwrap();
        let next =
            collect_sync(project.clone(), vec![second.to_string_lossy().into_owned()]).unwrap();
        edit_media(
            &root,
            vec![EditTarget {
                id: Some(next.files[1].id.clone()),
                ..target()
            }],
            None,
            Some(assignment()),
            false,
            |_| {},
        )
        .unwrap();
        let filed = tauri::async_runtime::block_on(ingest_file_review(
            project,
            vec!["Client".into()],
            review,
            FilingChannel::new(|_| Ok(())),
        ))
        .unwrap();
        assert_eq!(filed.files[1].status, "Verified");
        assert_eq!(filed.files[0].status, "Filed");
        assert!(edit_media(
            &root,
            vec![target()],
            Some("Proxy video".into()),
            None,
            false,
            |_| panic!("Rejected files must not advance progress"),
        )
        .is_err());
        let old = client.join("090_STOCK/first.mp4");
        let new = client.join("010_VIDEO_PROXY/first.mp4");
        fs::write(&new, b"unrelated").unwrap();
        assert!(reclassify(&root, &first.id, "Proxy video", "Stock").is_err());
        assert_eq!(fs::read(&new).unwrap(), b"unrelated");
        assert!(old.is_file());
        fs::remove_file(&new).unwrap();
        let moved = reclassify(&root, &first.id, "Proxy video", "Stock").unwrap();
        assert_eq!(moved.files[0].role, "Proxy video");
        assert!(!old.exists());
        assert_eq!(hash(&new).unwrap(), first.sha256);
        assert_eq!(hash(&source).unwrap(), first.sha256);
        assert_eq!(hash(Path::new(&first.inbox_path)).unwrap(), first.sha256);
    }
}
use serde_json::{json, Value};

#[derive(Deserialize)]
pub struct EditTarget {
    id: Option<String>,
    path: String,
    size: u64,
    modified: Option<String>,
}
#[derive(Deserialize, Serialize, Clone)]
pub struct Assignment {
    names: Vec<String>,
    paths: Vec<String>,
}

fn valid_role(name: &str, role: &str) -> bool {
    match crate::media_browser::media_kind(Path::new(name)) {
        Some("video") => matches!(
            role,
            "Proxy video" | "Full-resolution video" | "Stock" | "Miscellaneous"
        ),
        Some("audio") => matches!(role, "Raw audio" | "Clean audio" | "Music"),
        Some("image") => matches!(role, "Stills" | "Graphics" | "Stock" | "Miscellaneous"),
        _ => false,
    }
}
fn set_clients(file: &mut IngestFile, assignment: Assignment) -> Result<(), String> {
    if assignment.paths.len() != assignment.names.len()
        || assignment.paths.iter().any(|p| !valid_client_path(p))
        || assignment.names.iter().any(|n| !valid_client_name(n))
    {
        return Err("Invalid client assignment".into());
    }
    file.client = assignment.names.first().cloned();
    file.clients = assignment.names;
    file.client_paths = assignment.paths;
    Ok(())
}
pub(super) fn write_plan(root: &Path, plan: &SourcePlan) -> Result<(), String> {
    let path = root.join("_INGEST/state/selection.json");
    let temp = path.with_extension(format!("{}.tmp", Uuid::new_v4()));
    let mut file = fs::File::create(&temp).map_err(|e| e.to_string())?;
    serde_json::to_writer(&mut file, plan).map_err(|e| e.to_string())?;
    file.sync_all().map_err(|e| e.to_string())?;
    drop(file);
    atomic_replace(&temp, &path)
}
pub(super) fn apply_source_decisions(
    plan: &SourcePlan,
    file: &mut IngestFile,
) -> Result<(), String> {
    if let Some(item) = plan.sources.iter().find(|v| {
        v["path"] == file.source
            && v["size"].as_u64().is_none_or(|s| s == file.size)
            && v["modified"]
                .as_str()
                .is_none_or(|m| Some(m) == file.source_modified.as_deref())
    }) {
        if let Some(role) = item["role"]
            .as_str()
            .filter(|role| valid_role(&file.name, role))
        {
            file.role = role.into();
        }
        if !item["assignment"].is_null() {
            set_clients(
                file,
                serde_json::from_value(item["assignment"].clone()).map_err(|e| e.to_string())?,
            )?;
        }
    }
    Ok(())
}

// Resolve queued edits again under the writer lease. The collector may have
// committed a file since the user selected it. Only patch the requested field.
#[tauri::command]
pub async fn ingest_edit_media(
    project_root: String,
    targets: Vec<EditTarget>,
    role: Option<String>,
    assignment: Option<Assignment>,
    share: bool,
    on_progress: tauri::ipc::Channel<usize>,
) -> Result<(Manifest, SourcePlan), String> {
    crate::background::run(move || {
        let total = targets.len();
        let mut last = std::time::Instant::now();
        edit_media(Path::new(&project_root), targets, role, assignment, share, |done| {
            if done == total || last.elapsed().as_millis() >= 80 {
                let _ = on_progress.send(done);
                last = std::time::Instant::now();
            }
        })
    })
    .await?
}
fn edit_media(
    root: &Path,
    targets: Vec<EditTarget>,
    role: Option<String>,
    assignment: Option<Assignment>,
    share: bool,
    mut report: impl FnMut(usize),
) -> Result<(Manifest, SourcePlan), String> {
    let _lease = acquire_edit_lease(root)?;
    let mut state = read_manifest(root)?;
    let mut plan = read_source_plan(root)?;
    let mut changed = false;
    let mut queued = false;
    for (index, target) in targets.into_iter().enumerate() {
        let file = state.files.iter_mut().find(|f| match &target.id {
            Some(id) => f.id == *id,
            None => {
                f.source == target.path
                    && f.size == target.size
                    && f.source_modified == target.modified
            }
        });
        let merge = |mut old: Assignment| {
            if let Some(next) = &assignment {
                if !share {
                    return next.clone();
                }
                for (path, name) in next.paths.iter().zip(&next.names) {
                    if !old.paths.contains(path) {
                        old.paths.push(path.clone());
                        old.names.push(name.clone());
                    }
                }
            }
            old
        };
        if let Some(f) = file {
            if f.status != "Verified" || !f.destinations.is_empty() {
                return Err(format!("{} has already been organised.", f.name));
            }
            if let Some(r) = &role {
                if !valid_role(&f.name, r) {
                    return Err("Incompatible media type".into());
                }
                f.role = r.clone();
            }
            if assignment.is_some() {
                let names = if f.clients.is_empty() {
                    f.client.iter().cloned().collect()
                } else {
                    f.clients.clone()
                };
                let paths = if f.client_paths.is_empty() {
                    names.clone()
                } else {
                    f.client_paths.clone()
                };
                set_clients(f, merge(Assignment { names, paths }))?;
            }
            append_journal(
                root,
                json!({"action":"decision_updated","at":chrono::Utc::now().to_rfc3339(),"file_id":f.id,"client_paths":f.client_paths,"role":f.role}),
            )?;
            changed = true;
        } else {
            let item = plan
                .sources
                .iter_mut()
                .find(|v| {
                    target.id.is_none()
                        && v["path"] == target.path
                        && v["size"] == target.size
                        && v["modified"].as_str() == target.modified.as_deref()
                })
                .ok_or("This import changed. Refresh and try again.")?;
            if let Some(r) = &role {
                if !valid_role(&target.path, r) {
                    return Err("Incompatible media type".into());
                }
                item["role"] = Value::String(r.clone());
            }
            if assignment.is_some() {
                let old =
                    serde_json::from_value(item["assignment"].clone()).unwrap_or(Assignment {
                        names: vec![],
                        paths: vec![],
                    });
                item["assignment"] = json!(merge(old));
            }
            queued = true;
        }
        report(index + 1);
    }
    if queued {
        plan.revision = Uuid::new_v4().to_string();
        write_plan(root, &plan)?;
    }
    if changed {
        write_manifest(root, &state)?;
    }
    Ok((state, plan))
}

#[tauri::command]
pub async fn ingest_file_review(
    project_root: String,
    eligible_client_paths: Vec<String>,
    review: Vec<FilingPreview>,
    on_progress: FilingChannel,
) -> Result<Manifest, String> {
    crate::background::run(move || {
        let root = Path::new(&project_root);
        let lease = acquire_edit_lease(root)?;
        let ids: std::collections::HashSet<_> = review.iter().map(|r| r.file_id.clone()).collect();
        let mut current =
            preview_filing_sync(project_root.clone(), Some(eligible_client_paths.clone()))?;
        current.retain(|r| ids.contains(&r.file_id));
        if current != review || current.iter().any(|r| r.issue.is_some()) || current.is_empty() {
            return Err(
                "Destinations changed. Close this review and check the files again.".into(),
            );
        }
        let mut state = read_manifest(root)?;
        let result = file_with_lease(
            root,
            &mut state,
            Some(eligible_client_paths),
            Some(ids),
            &lease,
            Some(&on_progress),
        );
        if !root.join("_INGEST/state/collector.lock").exists() {
            let _ = write_progress(
                root,
                if result.is_ok() { "complete" } else { "paused" },
                "",
                1,
                1,
            );
        }
        result
    })
    .await?
}

#[tauri::command]
pub async fn ingest_reclassify(
    project_root: String,
    file_id: String,
    role: String,
    previous_role: String,
) -> Result<Manifest, String> {
    crate::background::run(move || {
        reclassify(Path::new(&project_root), &file_id, &role, &previous_role)
    })
    .await?
}
// A destination could appear between preflight and commit. Never overwrite it.
#[cfg(windows)]
fn move_unique(from: &Path, to: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn MoveFileExW(existing: *const u16, new: *const u16, flags: u32) -> i32;
    }
    let from: Vec<_> = from.as_os_str().encode_wide().chain(Some(0)).collect();
    let to: Vec<_> = to.as_os_str().encode_wide().chain(Some(0)).collect();
    if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), 0x8) } == 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}
#[cfg(not(windows))]
fn move_unique(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::hard_link(from, to)?;
    if let Err(error) = fs::remove_file(from) {
        let _ = fs::remove_file(to);
        return Err(error);
    }
    Ok(())
}
fn reclassify(root: &Path, id: &str, role: &str, previous: &str) -> Result<Manifest, String> {
    let lease = acquire_edit_lease(root)?;
    let mut state = read_manifest(root)?;
    let file = state
        .files
        .iter()
        .find(|f| f.id == id)
        .ok_or("File unavailable")?;
    if file.status != "Filed"
        || file.role != previous
        || !valid_role(&file.name, role)
        || file.destinations.is_empty()
    {
        return Err("This file changed. Check its current type first.".into());
    }
    let project = root.canonicalize().map_err(|e| e.to_string())?;
    let mut moves = Vec::new();
    let paths = if file.client_paths.is_empty() {
        &file.clients
    } else {
        &file.client_paths
    };
    for dest in &file.destinations {
        let old = PathBuf::from(dest);
        let canonical = old.canonicalize().map_err(|e| e.to_string())?;
        let client = paths
            .iter()
            .filter(|p| valid_client_path(p))
            .map(|p| root.join(p))
            .find(|p| old.starts_with(p))
            .ok_or("Unknown client folder")?;
        let base = client.canonicalize().map_err(|e| e.to_string())?;
        let folder = |r: &str| -> Result<PathBuf, String> {
            let rel = crate::workspace::destination_for_client_in_config(
                &client,
                role_purpose(r).ok_or("Unknown media type")?,
                None,
            )?
            .unwrap_or(role_destination(r).ok_or("Unknown media type")?.into());
            let dir = client.join(rel);
            if !dir
                .canonicalize()
                .map_err(|e| e.to_string())?
                .starts_with(&base)
            {
                return Err("Invalid client folder".into());
            }
            Ok(dir)
        };
        if !base.starts_with(&project)
            || !canonical.starts_with(&base)
            || old.parent() != Some(folder(previous)?.as_path())
            || state.files.iter().any(|other| {
                other.id != id
                    && other
                        .destinations
                        .iter()
                        .any(|p| p.eq_ignore_ascii_case(dest))
            })
            || Path::new(&file.source).canonicalize().ok().as_ref() == Some(&canonical)
            || hash_with_lease(&old, Some(&lease))? != file.sha256
        {
            return Err("Cannot move a shared, original, or changed file.".into());
        }
        let new = folder(role)?.join(old.file_name().ok_or("Missing file name")?);
        if new != old && new.exists() {
            return Err(format!("A file already exists at {}", new.display()));
        }
        moves.push((old, new));
    }
    append_journal(
        root,
        json!({"action":"reclassify_started","file_id":id,"moves":moves,"at":chrono::Utc::now().to_rfc3339()}),
    )?;
    let f = state.files.iter_mut().find(|f| f.id == id).unwrap();
    f.role = role.into();
    f.destinations = moves
        .iter()
        .map(|(_, p)| p.to_string_lossy().into_owned())
        .collect();
    let mut done = 0;
    let result = (|| {
        for (old, new) in &moves {
            if old != new {
                move_unique(old, new).map_err(|e| e.to_string())?;
            }
            done += 1;
        }
        write_manifest(root, &state)
    })();
    if let Err(error) = result {
        for (old, new) in moves[..done].iter().rev() {
            if old != new {
                move_unique(new, old).map_err(|e| {
                    format!(
                        "{error}. Restore {} from {}: {e}",
                        old.display(),
                        new.display()
                    )
                })?;
            }
        }
        return Err(error);
    }
    append_journal(
        root,
        json!({"action":"reclassified","file_id":id,"role":role,"at":chrono::Utc::now().to_rfc3339()}),
    )?;
    Ok(state)
}
