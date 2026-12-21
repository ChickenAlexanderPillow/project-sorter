//! One outstanding Organise move per manifest writer. A .moving file may be
//! the only collected copy. Never include it in partial-copy cleanup.
use super::*;
use decisions::move_unique;

#[derive(Serialize, Deserialize)]
struct Move {
    id: String,
    source: PathBuf,
    stage: PathBuf,
    dest: PathBuf,
    digest: String,
}

pub(super) fn pending(root: &Path) -> PathBuf {
    root.join("_INGEST/state/pending-move.json")
}

fn io(e: std::io::Error) -> String {
    e.to_string()
}

fn owned_path(root: &Path, f: &IngestFile) -> bool {
    let rel = Path::new(&f.relative_path);
    let batch = root.join("_INGEST/sources").join(&f.batch_id);
    let path = Path::new(&f.inbox_path);
    Uuid::parse_str(&f.batch_id).is_ok()
        && valid_client_name(&f.batch_id)
        && valid_client_path(&f.relative_path)
        && rel.file_name() == Some(f.name.as_ref())
        && batch.join(rel) == path
        && !Path::new(&f.source).starts_with(root.join("_INGEST"))
        && root.canonicalize().is_ok_and(|base| {
            path.parent().and_then(|p| p.canonicalize().ok())
                == base
                    .join("_INGEST/sources")
                    .join(&f.batch_id)
                    .join(rel)
                    .parent()
                    .map(Path::to_owned)
        })
}

pub(super) fn can_move(
    root: &Path,
    state: &Manifest,
    i: usize,
    targets: &[(String, String)],
    current: &str,
    previous: &[String],
    lease: &WriterLease,
) -> Result<bool, String> {
    let f = &state.files[i];
    if f.destinations.len() + 1 != targets.len() || !owned_path(root, f) {
        return Ok(false);
    }
    let path = Path::new(&f.inbox_path);
    let inbox_key = normalized_path(path);
    if !fs::symlink_metadata(path).is_ok_and(|m| m.is_file())
        || state.files.iter().enumerate().any(|(j, other)| {
            j != i
                && (normalized_path(Path::new(&other.inbox_path)) == inbox_key
                    || other
                        .destinations
                        .iter()
                        .any(|p| normalized_path(Path::new(p)) == inbox_key))
        })
        || same_source_path(Path::new(&f.source), path)
        || same_source_path(&Path::new(&f.source).join(&f.relative_path), path)
    {
        return Ok(false);
    }
    // Every other assignment must have its own committed destination. Recheck
    // older commits on resume. This run's copies have just been verified.
    for (_, target) in targets {
        if target == current {
            continue;
        }
        if !valid_client_path(target) {
            return Ok(false);
        }
        let Some(dest) = f
            .destinations
            .iter()
            .find(|p| Path::new(p).starts_with(root.join(target)))
        else {
            return Ok(false);
        };
        if previous.contains(dest) && hash_with_lease(Path::new(dest), Some(lease))? != f.sha256 {
            return Err(format!("Previously filed media changed: {dest}"));
        }
    }
    Ok(true)
}

// Some SMB shares persist the Hidden bit after renaming a dotfile. Also
// handle moves resumed from the old .pepper-*.moving naming scheme.
#[cfg(windows)]
fn ensure_visible(path: &Path) -> Result<(), String> {
    use std::os::windows::fs::MetadataExt;
    use windows::Win32::Storage::FileSystem::{
        SetFileAttributesW, FILE_ATTRIBUTE_HIDDEN, FILE_ATTRIBUTE_NORMAL, FILE_FLAGS_AND_ATTRIBUTES,
    };
    let attrs = fs::symlink_metadata(path).map_err(io)?.file_attributes();
    if attrs & FILE_ATTRIBUTE_HIDDEN.0 != 0 {
        let remaining = attrs & !FILE_ATTRIBUTE_HIDDEN.0;
        let flags = if remaining == 0 { FILE_ATTRIBUTE_NORMAL } else { FILE_FLAGS_AND_ATTRIBUTES(remaining) };
        let name = windows::core::HSTRING::from(path.as_os_str());
        unsafe { SetFileAttributesW(&name, flags) }
            .map_err(|e| format!("Could not make {} visible: {e}", path.display()))?;
    }
    Ok(())
}

impl Move {
    fn start(root: &Path, f: &IngestFile, dest: &Path) -> Result<Self, String> {
        let op = Self {
            id: f.id.clone(),
            source: f.inbox_path.clone().into(),
            stage: dest.with_file_name(format!("pepper-{}.moving", Uuid::new_v4())),
            dest: dest.to_owned(),
            digest: f.sha256.clone(),
        };
        if pending(root).try_exists().map_err(io)? {
            return Err("An Organise move needs recovery".into());
        }
        append_journal(
            root,
            serde_json::json!({"action":"move_started","move":op,"at":chrono::Utc::now().to_rfc3339()}),
        )?;
        replace_json(&pending(root), &op, false)?;
        Ok(op)
    }

    fn finish(&self, root: &Path, action: &str) -> Result<(), String> {
        append_journal(
            root,
            serde_json::json!({"action":action,"file_id":self.id,"destination":self.dest,"at":chrono::Utc::now().to_rfc3339()}),
        )?;
        fs::remove_file(pending(root)).map_err(io)
    }

    fn restore(&self, root: &Path) -> Result<(), String> {
        move_unique(&self.stage, &self.source).map_err(|e| {
            format!(
                "Organise paused. Preserved media at {}: {e}",
                self.stage.display()
            )
        })?;
        self.finish(root, "move_restored")
    }

    fn commit(&self, root: &Path, state: &mut Manifest, i: usize) -> Result<(), String> {
        #[cfg(windows)]
        ensure_visible(&self.dest)?;
        let f = &mut state.files[i];
        if Path::new(&f.inbox_path) != self.dest {
            f.inbox_path = self.dest.to_string_lossy().into_owned();
            f.destinations.push(f.inbox_path.clone());
            f.status = "Filed".into();
            write_manifest(root, state)?;
        }
        // A backup pointing to the old inbox would lose the only location.
        replace_json(
            &manifest_path(root).with_extension("json.bak"),
            state,
            false,
        )?;
        self.finish(root, "move_committed")
    }
}

pub(super) fn file(
    root: &Path,
    state: &mut Manifest,
    i: usize,
    dest: &Path,
    lease: &WriterLease,
    mut checking: impl FnMut(u64),
) -> Result<bool, String> {
    lease.check_owner()?;
    let f = &state.files[i];
    let op = Move::start(root, f, dest)?;
    if let Err(e) = move_unique(&op.source, &op.stage) {
        // An SMB timeout may mean the rename actually succeeded. Only fall
        // back when the original is positively present and the stage absent.
        if op.source.try_exists().map_err(io)? && !op.stage.try_exists().map_err(io)? {
            op.finish(root, "move_fallback")?;
            return Ok(false);
        }
        return Err(format!("Organise move needs recovery: {e}"));
    }
    // move_unique cannot copy across volumes. Collect verified the bytes
    // and preserved the source mtime. Rehash only if that evidence is stale
    // or unavailable. Same-size edits preserving mtime are not detectable here.
    let staged = match fs::symlink_metadata(&op.stage) {
        Ok(m) if m.is_file() && m.len() == f.size => m,
        _ => {
            op.restore(root)?;
            return Err(format!("Inbox file is missing or changed: {}", f.name));
        }
    };
    let modified = staged.modified().ok();
    if f.timestamp_warning.is_some()
        || modified.is_none()
        || modified.and_then(timestamp_ns) != f.source_modified
    {
        checking(0);
        let digest = hash_with_progress(&op.stage, Some(lease), &mut checking);
        if digest.as_ref() != Ok(&op.digest) {
            op.restore(root)?;
            return Err(digest
                .err()
                .unwrap_or_else(|| format!("Inbox file is missing or changed: {}", f.name)));
        }
    }
    lease.check_owner()?;
    // Publish without replacing a file created after the destination check.
    if let Err(e) = move_unique(&op.stage, &op.dest) {
        if op.stage.try_exists().map_err(io)? {
            op.restore(root)?;
        }
        return Err(format!("Could not finish organising {}: {e}", f.name));
    }
    // Leave the journal intact on any ambiguity after publication. Recovery
    // independently verifies the destination before committing the manifest.
    let published = fs::symlink_metadata(&op.dest).map_err(io)?;
    if !published.is_file() || published.len() != f.size {
        return Err("Moved file is missing or changed. Media preserved for recovery.".into());
    }
    if published.modified().ok() != modified {
        checking(0);
        if hash_with_progress(&op.dest, Some(lease), checking)? != op.digest {
            return Err("Moved file changed. Media preserved for recovery.".into());
        }
        lease.check_owner()?;
    }
    op.commit(root, state, i)?;
    Ok(true)
}

pub(super) fn recover(root: &Path, lease: &WriterLease) -> Result<(), String> {
    let bytes = match super::snapshot::read(&pending(root)) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        other => other.map_err(io)?,
    };
    let op: Move = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    let mut state = read_manifest(root)?;
    let i = state
        .files
        .iter()
        .position(|f| f.id == op.id)
        .ok_or("Unknown pending Organise file")?;
    let f = &state.files[i];
    let committed = Path::new(&f.inbox_path) == op.dest && f.status == "Filed";
    let mut original = f.clone();
    original.inbox_path = op.source.to_string_lossy().into_owned();
    let stage_id = op
        .stage
        .file_name()
        .and_then(|n| n.to_str())
        .and_then(|n| n.strip_prefix("pepper-").or_else(|| n.strip_prefix(".pepper-")))
        .and_then(|n| n.strip_suffix(".moving"));
    let parent = op
        .dest
        .parent()
        .ok_or("Invalid Organise destination")?
        .canonicalize()
        .map_err(io)?;
    let base = root.canonicalize().map_err(io)?;
    if !owned_path(root, &original)
        || op.digest != f.sha256
        || (!committed && (op.source != Path::new(&f.inbox_path) || f.status != "Verified"))
        || op.stage.parent() != op.dest.parent()
        || !stage_id.is_some_and(|id| Uuid::parse_str(id).is_ok())
        || !parent.starts_with(&base)
        || parent.starts_with(base.join("_INGEST"))
        || op.dest == op.stage
    {
        return Err("Cannot safely recover this Organise move. Media preserved.".into());
    }
    lease.check_owner()?;
    if op.source.try_exists().map_err(io)? {
        if committed || op.stage.try_exists().map_err(io)? {
            return Err("Conflicting Organise locations. Both files preserved.".into());
        }
        return op.finish(root, "move_cancelled");
    }
    if !committed && op.stage.try_exists().map_err(io)? {
        if !fs::symlink_metadata(&op.stage).map_err(io)?.is_file() {
            return Err("Invalid Organise stage".into());
        }
        // A crash can interrupt verification itself. Check the staged copy
        // before returning it to the verified inbox, even if timestamps match.
        if hash_with_lease(&op.stage, Some(lease))? != op.digest {
            return Err("Interrupted file changed. Staged media preserved for recovery.".into());
        }
        lease.check_owner()?;
        return op.restore(root);
    }
    if !fs::symlink_metadata(&op.dest).map_err(io)?.is_file()
        || hash_with_lease(&op.dest, Some(lease))? != op.digest
    {
        return Err("Moved file changed. Media preserved for recovery.".into());
    }
    op.commit(root, &mut state, i)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn setup(root: &Path, names: &[&str]) -> (PathBuf, PathBuf, PathBuf) {
        for name in names {
            fs::create_dir_all(root.join(name).join("01_MEDIA/040_AUDIO_RAW")).unwrap();
        }
        let original = root.join("card.wav");
        fs::write(&original, b"sample audio").unwrap();
        let mut state = collect_sync(
            root.to_string_lossy().into_owned(),
            vec![original.to_string_lossy().into_owned()],
        )
        .unwrap();
        let f = &mut state.files[0];
        f.clients = names.iter().map(|s| s.to_string()).collect();
        f.client_paths = f.clients.clone();
        let inbox = PathBuf::from(&f.inbox_path);
        write_manifest(root, &state).unwrap();
        (
            original,
            inbox,
            root.join(names[0]).join("01_MEDIA/040_AUDIO_RAW/card.wav"),
        )
    }

    #[test]
    fn unchanged_move_skips_readback_but_uncertain_timestamps_require_it() {
        for case in ["unchanged", "missing", "warning", "changed"] {
            let temp = tempfile::tempdir().unwrap();
            let root = temp.path();
            let (original, inbox, dest) = setup(root, &["A"]);
            let mut state = read_manifest(root).unwrap();
            match case {
                "missing" => state.files[0].source_modified = None,
                "warning" => state.files[0].timestamp_warning = Some("Uncertain date".into()),
                "changed" => filetime::set_file_mtime(&inbox, filetime::FileTime::from_unix_time(1600000000, 0)).unwrap(),
                _ => {}
            }
            write_manifest(root, &state).unwrap();
            HASH_READS.with(|reads| reads.borrow_mut().clear());
            let done = file_sync(root.to_string_lossy().into_owned()).unwrap();
            let reads = HASH_READS.with(|reads| reads.take());
            assert_eq!(reads.len(), usize::from(case != "unchanged"), "{case}: {reads:?}");
            assert_eq!(done.files[0].status, "Filed");
            assert!(!inbox.exists() && !pending(root).exists());
            assert_eq!(fs::read(dest).unwrap(), fs::read(original).unwrap());
        }
    }

    fn exercise(root: &Path) {
        let project = root.to_string_lossy().into_owned();
        let (original, inbox, first) = setup(root, &["A", "B"]);
        let second = root.join("B/01_MEDIA/040_AUDIO_RAW/card.wav");
        let partial = file_selected_sync(project.clone(), Some(vec!["A".into()])).unwrap();
        assert_eq!(partial.files[0].status, "Verified");
        assert!(inbox.exists() && first.exists() && !second.exists());
        let done = file_selected_sync(project.clone(), Some(vec!["B".into()])).unwrap();
        assert_eq!(done.files[0].status, "Filed");
        assert_eq!(done.files[0].destinations.len(), 2);
        assert_eq!(Path::new(&done.files[0].inbox_path), second);
        assert!(!inbox.exists() && !pending(root).exists());
        for path in [&original, &first, &second] {
            assert_eq!(fs::read(path).unwrap(), b"sample audio");
        }
        let retry = collect_sync(project, vec![original.to_string_lossy().into_owned()]).unwrap();
        assert_eq!(retry.files.len(), 1);
        assert_eq!(retry.files[0].id, done.files[0].id);
    }

    #[test]
    fn shared_assignment_copies_then_moves_and_retries() {
        let temp = tempfile::tempdir().unwrap();
        exercise(temp.path());
    }

    #[test]
    #[ignore = "Uses only temporary generated fixtures under PEPPER_NAS_TEST_ROOT"]
    fn organise_live_nas() {
        let temp = tempfile::Builder::new()
            .prefix("Pepper-organise-")
            .tempdir_in(std::env::var("PEPPER_NAS_TEST_ROOT").unwrap())
            .unwrap();
        let fast = temp.path().join("fast");
        let (_, inbox, dest) = setup(&fast, &["A"]);
        HASH_READS.with(|reads| reads.borrow_mut().clear());
        file_sync(fast.to_string_lossy().into_owned()).unwrap();
        assert!(HASH_READS.with(|reads| reads.take()).is_empty());
        assert!(!inbox.exists());
        assert_eq!(fs::read(dest).unwrap(), b"sample audio");
        exercise(temp.path());
        interruptions(&temp.path().join("recovery"));
        resume_review(&temp.path().join("resume-review"));
    }

    #[test]
    fn interrupted_review_restores_stage_and_resumes_only_unfinished_reviewed_files() {
        let temp = tempfile::tempdir().unwrap();
        resume_review(temp.path());
    }

    fn resume_review(root: &Path) {
        let project = root.to_string_lossy().into_owned();
        let folder = root.join("A/01_MEDIA/040_AUDIO_RAW");
        fs::create_dir_all(&folder).unwrap();
        let sources = ["one.wav", "two.wav", "later.wav"].map(|name| {
            let path = root.join(name);
            fs::write(&path, name.as_bytes()).unwrap();
            path.to_string_lossy().into_owned()
        });
        let mut state = collect_sync(project.clone(), sources.to_vec()).unwrap();
        for f in &mut state.files {
            f.clients = vec!["A".into()];
            f.client_paths = f.clients.clone();
        }
        let lease = acquire_lease(root).unwrap();
        let ids = state.files.iter().filter(|f| f.name != "later.wav")
            .map(|f| f.id.clone()).collect();
        decisions::checkpoint_review(root, &mut state, &ids, &lease).unwrap();
        let first = state.files.iter().position(|f| f.name == "one.wav").unwrap();
        let second = state.files.iter().position(|f| f.name == "two.wav").unwrap();
        assert!(file(root, &mut state, first, &folder.join("one.wav"), &lease, |_| {}).unwrap());
        let op = Move::start(root, &state.files[second], &folder.join("two.wav")).unwrap();
        move_unique(&op.source, &op.stage).unwrap();
        drop(lease);
        // Simulate a terminated process leaving the writer lock behind.
        let lock = root.join("_INGEST/state/writer.lock");
        fs::write(&lock, "machine=other").unwrap();
        assert!(ingest_recover_stale_lease_sync(project.clone()).is_err());
        assert!(op.stage.exists());
        filetime::set_file_mtime(&lock, filetime::FileTime::from_unix_time(0,0)).unwrap();
        ingest_recover_stale_lease_sync(project.clone()).unwrap();
        let restored = ingest_load_sync(project.clone()).unwrap();
        assert!(op.source.exists() && !op.stage.exists());
        assert_eq!(restored.files[first].status, "Filed");
        assert_eq!(restored.files[second].status, "Verified");
        let mut rows = preview_filing_sync(project.clone(), None).unwrap();
        rows.retain(|r| restored.pending_organise.contains(&r.file_id));
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].name, "two.wav");
        let done = tauri::async_runtime::block_on(decisions::ingest_file_review(
            project.clone(), vec!["A".into()], rows, FilingChannel::new(|_| Ok(())),
        )).unwrap();
        assert!(done.pending_organise.is_empty());
        assert!(read_manifest(root).unwrap().pending_organise.is_empty());
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 2);
        assert_eq!(preview_filing_sync(project, None).unwrap()[0].name, "later.wav");
        for path in sources {
            assert_eq!(fs::read(&path).unwrap(), Path::new(&path).file_name().unwrap().to_str().unwrap().as_bytes());
        }
    }

    fn interruptions(root: &Path) {
        let project = root.to_string_lossy().into_owned();
        let (original, inbox, dest) = setup(root, &["A"]);
        let state = read_manifest(root).unwrap();
        let op = Move::start(root, &state.files[0], &dest).unwrap();
        move_unique(&inbox, &op.stage).unwrap();
        let restored = ingest_load_sync(project.clone()).unwrap();
        assert_eq!(restored.files[0].status, "Verified");
        assert!(inbox.exists() && !op.stage.exists() && !pending(root).exists());
        let mut op = Move::start(root, &restored.files[0], &dest).unwrap();
        assert!(op.stage.file_name().unwrap().to_str().unwrap().starts_with("pepper-"));
        // Simulate an interrupted move from a previous Pepper build.
        op.stage = dest.with_file_name(format!(".pepper-{}.moving", Uuid::new_v4()));
        replace_json(&pending(root), &op, false).unwrap();
        move_unique(&inbox, &op.stage).unwrap();
        move_unique(&op.stage, &dest).unwrap();
        #[cfg(windows)]
        {
            use windows::Win32::Storage::FileSystem::*;
            let name = windows::core::HSTRING::from(dest.as_os_str());
            unsafe { SetFileAttributesW(&name, FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_ARCHIVE) }.unwrap();
        }
        HASH_READS.with(|reads| reads.borrow_mut().clear());
        let done = ingest_load_sync(project.clone()).unwrap();
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            use windows::Win32::Storage::FileSystem::{FILE_ATTRIBUTE_ARCHIVE, FILE_ATTRIBUTE_HIDDEN};
            let attrs = fs::metadata(&dest).unwrap().file_attributes();
            assert_eq!(attrs & FILE_ATTRIBUTE_HIDDEN.0, 0);
            assert_ne!(attrs & FILE_ATTRIBUTE_ARCHIVE.0, 0);
        }
        assert_eq!(HASH_READS.with(|reads| reads.take()), vec![dest.clone()]);
        assert_eq!(done.files[0].status, "Filed");
        assert_eq!(Path::new(&done.files[0].inbox_path), dest);
        assert!(!pending(root).exists());
        fs::write(manifest_path(root), b"invalid").unwrap();
        let recovered = ingest_load_sync(project).unwrap();
        assert_eq!(recovered.files[0].destinations, done.files[0].destinations);
        assert_eq!(fs::read(original).unwrap(), fs::read(dest).unwrap());
    }

    #[test]
    fn changed_interrupted_stage_is_preserved_and_cannot_resume() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let (original, inbox, dest) = setup(root, &["A"]);
        let state = read_manifest(root).unwrap();
        let op = Move::start(root, &state.files[0], &dest).unwrap();
        move_unique(&inbox, &op.stage).unwrap();
        fs::write(&op.stage, b"altered data").unwrap();
        let err = ingest_load_sync(root.to_string_lossy().into_owned()).err().unwrap();
        assert!(err.contains("Staged media preserved"));
        assert!(pending(root).exists() && op.stage.exists());
        assert!(!inbox.exists() && !dest.exists());
        assert_eq!(fs::read(original).unwrap(), b"sample audio");
    }

    #[test]
    fn interrupted_move_restores_stage_or_finishes_published_file() {
        let temp = tempfile::tempdir().unwrap();
        interruptions(temp.path());
    }

    #[test]
    fn organising_an_in_place_original_always_copies() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let project = root.to_string_lossy().into_owned();
        let dir = root.join("A/01_MEDIA/040_AUDIO_RAW");
        fs::create_dir_all(&dir).unwrap();
        let inbox = root
            .join("_INGEST/sources")
            .join(Uuid::new_v4().to_string());
        fs::create_dir_all(&inbox).unwrap();
        let source = inbox.join("original.wav");
        fs::write(&source, b"original").unwrap();
        let mut state =
            collect_sync(project.clone(), vec![source.to_string_lossy().into_owned()]).unwrap();
        state.files[0].client = Some("A".into());
        write_manifest(root, &state).unwrap();
        let done = file_sync(project).unwrap();
        assert_eq!(done.files[0].status, "Filed");
        assert_eq!(Path::new(&done.files[0].inbox_path), source);
        assert_eq!(fs::read(source).unwrap(), b"original");
        assert_eq!(fs::read(dir.join("original.wav")).unwrap(), b"original");
    }

    #[test]
    fn late_collision_restores_inbox_without_overwrite() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let (_, inbox, dest) = setup(root, &["A"]);
        let lease = acquire_lease(root).unwrap();
        let mut state = read_manifest(root).unwrap();
        // Simulate a destination appearing after preflight on the fast path.
        fs::write(&dest, b"unrelated").unwrap();
        assert!(file(root, &mut state, 0, &dest, &lease, |_| panic!("unexpected hash")).is_err());
        assert_eq!(fs::read(&inbox).unwrap(), b"sample audio");
        assert_eq!(fs::read(&dest).unwrap(), b"unrelated");
        assert!(!pending(root).exists());
        // Also race publication during a fallback checksum.
        fs::remove_file(&dest).unwrap();
        state.files[0].source_modified = None;
        assert!(file(root, &mut state, 0, &dest, &lease, |_| fs::write(
            &dest,
            b"unrelated"
        )
        .unwrap())
        .is_err());
        assert_eq!(fs::read(inbox).unwrap(), b"sample audio");
        assert_eq!(fs::read(dest).unwrap(), b"unrelated");
        assert!(!pending(root).exists());
    }

    #[cfg(windows)]
    #[test]
    fn blocked_rename_uses_verified_copy() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let (_, inbox, dest) = setup(root, &["A"]);
        let _guard = stable_read(&inbox).unwrap();
        HASH_READS.with(|reads| reads.borrow_mut().clear());
        let state = file_sync(root.to_string_lossy().into_owned()).unwrap();
        assert_eq!(state.files[0].status, "Filed");
        assert_eq!(HASH_READS.with(|reads| reads.take()), vec![dest.clone()]);
        assert_eq!(fs::read(inbox).unwrap(), fs::read(dest).unwrap());
        assert!(!pending(root).exists());
    }
}
