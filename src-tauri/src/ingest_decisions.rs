use super::*;
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn active_copy_allows_only_appending_to_current_selection() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let project = root.to_string_lossy().into_owned();
        let stage = |rev: String, files| tauri::async_runtime::block_on(
            ingest_stage_sources(project.clone(), rev, files)
        );
        let first = json!({"path":"first.mp4","assignment":{"paths":["Client"],"names":["Client"]}});
        let plan = stage(String::new(), vec![first.clone()]).unwrap();
        let _collector = acquire_named_lease(root, "collector.lock").unwrap();
        assert!(stage(plan.revision.clone(), vec![]).is_err());
        assert!(stage(plan.revision.clone(), vec![json!({"path":"first.mp4"})]).is_err());
        let files = vec![first, json!({"path":"second.mp4"})];
        let next = stage(plan.revision.clone(), files.clone()).unwrap();
        assert!(stage(plan.revision, files.clone()).is_err());
        assert_eq!(next.sources, files);
        assert_eq!(read_source_plan(root).unwrap().sources, files);
    }

    #[test]
    fn pipelined_copy_verifies_partial_last_chunk_and_progress() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let lease = acquire_named_lease(root, "collector.lock").unwrap();
        let src = root.join("source");
        let dst = root.join("destination");
        let data: Vec<u8> = (0..9 * 1024 * 1024 + 113).map(|i| (i % 251) as u8).collect();
        fs::write(&src, &data).unwrap();
        let mut progress = 0;
        let digest = copy_with_heartbeat(&src, &dst, &lease, |n| {
            assert!(n > progress);
            progress = n;
        }).unwrap();
        assert_eq!(progress, data.len() as u64);
        assert_eq!(digest, format!("{:x}", Sha256::digest(&data)));
        let mut checked = 0;
        assert_eq!(digest, hash_with_progress(&dst, Some(&lease), |n| {
            assert!(n > checked);
            checked = n;
        }).unwrap());
        assert_eq!(checked, progress);
        let err = stream_chunks(fs::File::open(&src).unwrap(), |_| {}, |_| Err("stop".into()));
        assert_eq!(err.unwrap_err(), "stop");
        assert_eq!(fs::read(dst).unwrap(), data);
    }

    #[test]
    #[ignore = "Local throughput comparison using two generated 64 MiB sources"]
    fn compare_verified_transfer_concurrency() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        for i in 0..2 {
            fs::write(root.join(format!("in{i}")), vec![i as u8; 64*1024*1024]).unwrap();
        }
        let run = |i: usize| {
            let lease = acquire_named_lease(root, &format!("test{i}.lock")).unwrap();
            let src = root.join(format!("in{i}"));
            let dst = root.join(format!("out{i}"));
            let before = hash(&src).unwrap();
            let streamed = copy_with_heartbeat(&src, &dst, &lease, |_| {}).unwrap();
            assert_eq!(before, streamed);
            assert_eq!(hash(&dst).unwrap(), before);
        };
        for parallel in [false,true,true,false] {
            let start = std::time::Instant::now();
            if parallel {
                std::thread::scope(|scope| {scope.spawn(||run(0));run(1);});
            } else {run(0);run(1);}
            eprintln!("parallel {parallel} {:?}", start.elapsed());
        }
    }

    #[test]
    fn bulk_assign_during_collection() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let _collector = acquire_named_lease(root, "collector.lock").unwrap();
        let mut state = Manifest::default();
        let mut targets = Vec::new();
        for i in 0..500 {
            let path = format!("clip{i}.mp4");
            state.files.push(serde_json::from_value(json!({
                "id":path,"name":path,"source":path,"relative_path":path,"inbox_path":path,
                "role":"Proxy video","size":10,"sha256":"test","status":"Verified"
            })).unwrap());
            targets.push(EditTarget { id: Some(path.clone()), path, size: 10, modified: None });
        }
        write_manifest(root, &state).unwrap();
        let start = std::time::Instant::now();
        edit_media(root, targets, None, Some(Assignment {
            paths: vec!["Client".into()], names: vec!["Client".into()]
        }), false, |_| {}).unwrap();
        eprintln!("500 assignments took {:?}", start.elapsed());
        assert!(read_manifest(root).unwrap().files.iter().all(|f| f.client_paths == ["Client"]));
        let journal = fs::read_to_string(root.join("_INGEST/state/journal.jsonl")).unwrap();
        assert_eq!(journal.lines().count(), 500);
    }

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
        assert!(!Path::new(&first.inbox_path).exists());
        assert_eq!(Path::new(&moved.files[0].inbox_path), new);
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
    replace_json(&path, plan, false)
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
    let mut journal = Vec::new();
    let mut queued = false;
    let mut ids = std::collections::HashMap::new();
    let mut versions = std::collections::HashMap::new();
    let mut pending = std::collections::HashMap::new();
    let has_pending = targets.iter().any(|t| t.id.is_none());
    for (i, f) in state.files.iter().enumerate() {
        ids.insert(f.id.clone(), i);
        if has_pending {
            versions.entry((f.source.clone(), f.size, f.source_modified.clone())).or_insert(i);
        }
    }
    if has_pending {
        for (i, item) in plan.sources.iter().enumerate() {
            if let (Some(path), Some(size)) = (item["path"].as_str(), item["size"].as_u64()) {
                pending.entry((path.to_owned(), size, item["modified"].as_str().map(str::to_owned))).or_insert(i);
            }
        }
    }
    for (index, target) in targets.into_iter().enumerate() {
        let version = (target.path, target.size, target.modified);
        let file = match &target.id {
            Some(id) => ids.get(id),
            None => versions.get(&version),
        }.map(|&i| &mut state.files[i]);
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
            serde_json::to_writer(&mut journal,
                &json!({"action":"decision_updated","at":chrono::Utc::now().to_rfc3339(),"file_id":f.id,"client_paths":f.client_paths,"role":f.role}),
            ).map_err(|e| e.to_string())?;
            journal.push(b'\n');
        } else {
            let &i = pending.get(&version).filter(|_| target.id.is_none())
                .ok_or("This import changed. Refresh and try again.")?;
            let item = &mut plan.sources[i];
            if let Some(r) = &role {
                if !valid_role(&version.0, r) {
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
    _lease.check_owner()?;
    if queued {
        plan.revision = Uuid::new_v4().to_string();
        write_plan(root, &plan)?;
    }
    if !journal.is_empty() {
        append_journal_bytes(root, &journal)?;
        write_manifest(root, &state)?;
    }
    Ok((state, plan))
}

// Persist confirmed IDs before the first move. A later collector may add new
// verified files, so a retry must never assume all current files were reviewed.
pub(super) fn checkpoint_review(
    root: &Path,
    state: &mut Manifest,
    ids: &std::collections::HashSet<String>,
    lease: &WriterLease,
) -> Result<(), String> {
    lease.check_owner()?;
    let previous: std::collections::HashSet<_> = state.pending_organise.iter().collect();
    state.pending_organise = state.files.iter()
        .filter(|f| f.status == "Verified" && (ids.contains(&f.id) || previous.contains(&f.id)))
        .map(|f| f.id.clone())
        .collect();
    write_manifest(root, state)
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
        let mut state = read_manifest(root)?;
        let mut current = preview_assignments(root, &state, Some(&eligible_client_paths))?;
        current.retain(|r| ids.contains(&r.file_id));
        if current != review || current.iter().any(|r| r.issue.is_some()) || current.is_empty() {
            return Err(
                "Destinations changed. Close this review and check the files again.".into(),
            );
        }
        checkpoint_review(root, &mut state, &ids, &lease)?;
        let result = file_with_lease(
            root,
            &mut state,
            Some(eligible_client_paths),
            Some(ids.clone()),
            &lease,
            Some(&on_progress),
            FilingMode::Organise,
        ).and_then(|mut filed| {
            lease.check_owner()?;
            filed.pending_organise.retain(|id| !ids.contains(id));
            write_manifest(root, &filed)?;
            Ok(filed)
        });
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
pub(super) fn move_unique(from: &Path, to: &Path) -> std::io::Result<()> {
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
pub(super) fn move_unique(from: &Path, to: &Path) -> std::io::Result<()> {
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
            let dir = crate::workspace::join_relative(&client, &rel);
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
    if let Some((_, new)) = moves.iter().find(|(old, _)| old == Path::new(&f.inbox_path)) {
        f.inbox_path = new.to_string_lossy().into_owned();
    }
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
