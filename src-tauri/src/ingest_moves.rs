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
    if !fs::symlink_metadata(path).is_ok_and(|m| m.is_file())
        || state.files.iter().enumerate().any(|(j, other)| {
            j != i
                && (normalized_path(Path::new(&other.inbox_path)) == normalized_path(path)
                    || other
                        .destinations
                        .iter()
                        .any(|p| normalized_path(Path::new(p)) == normalized_path(path)))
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

impl Move {
    fn start(root: &Path, f: &IngestFile, dest: &Path) -> Result<Self, String> {
        let op = Self {
            id: f.id.clone(),
            source: f.inbox_path.clone().into(),
            stage: dest.with_file_name(format!(".pepper-{}.moving", Uuid::new_v4())),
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
    checking(0);
    let digest = hash_with_progress(&op.stage, Some(lease), checking);
    lease.check_owner()?;
    if digest.as_ref() != Ok(&op.digest) {
        op.restore(root)?;
        return Err(digest
            .err()
            .unwrap_or_else(|| format!("Inbox file is missing or changed: {}", f.name)));
    }
    // Same-directory rename publishes the verified bytes without replacing
    // an existing file, including one created during the verification read.
    if let Err(e) = move_unique(&op.stage, &op.dest) {
        if op.stage.try_exists().map_err(io)? {
            op.restore(root)?;
        }
        return Err(format!("Could not finish organising {}: {e}", f.name));
    }
    op.commit(root, state, i)?;
    Ok(true)
}

pub(super) fn recover(root: &Path, lease: &WriterLease) -> Result<(), String> {
    let bytes = match fs::read(pending(root)) {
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
        .and_then(|n| n.strip_prefix(".pepper-"))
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
        exercise(temp.path());
        interruptions(&temp.path().join("recovery"));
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
        let op = Move::start(root, &restored.files[0], &dest).unwrap();
        move_unique(&inbox, &op.stage).unwrap();
        move_unique(&op.stage, &dest).unwrap();
        let done = ingest_load_sync(project.clone()).unwrap();
        assert_eq!(done.files[0].status, "Filed");
        assert_eq!(Path::new(&done.files[0].inbox_path), dest);
        assert!(!pending(root).exists());
        fs::write(manifest_path(root), b"invalid").unwrap();
        let recovered = ingest_load_sync(project).unwrap();
        assert_eq!(recovered.files[0].destinations, done.files[0].destinations);
        assert_eq!(fs::read(original).unwrap(), fs::read(dest).unwrap());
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
        let state = file_sync(root.to_string_lossy().into_owned()).unwrap();
        assert_eq!(state.files[0].status, "Filed");
        assert_eq!(fs::read(inbox).unwrap(), fs::read(dest).unwrap());
        assert!(!pending(root).exists());
    }
}
