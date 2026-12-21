//! Recover display progress without locking media or trusting a stale 0/1 counter.
use super::*;
use std::io::{Seek, SeekFrom};

pub(super) fn snapshot(
    root: &Path,
    phase: &str,
    source: &str,
    completed: usize,
    total: usize,
    bytes: u64,
    size: u64,
    completed_sources: Option<&[String]>,
) -> IngestProgress {
    let completed_sources = completed_sources.map(|s| s.to_vec()).unwrap_or_else(|| {
        fs::read(root.join("_INGEST/state/progress.json"))
            .ok()
            .and_then(|b| serde_json::from_slice::<IngestProgress>(&b).ok())
            .map_or_else(Vec::new, |p| p.completed_sources)
    });
    IngestProgress {
        transfers: Vec::new(),
        project_root: root.to_string_lossy().into_owned(),
        phase: phase.into(),
        source: source.into(),
        completed,
        total,
        bytes_copied: bytes,
        file_size: size,
        completed_sources,
        updated_at: chrono::Utc::now().to_rfc3339(),
    }
}
fn journal_tail(root: &Path) -> Vec<serde_json::Value> {
    let read = (|| -> std::io::Result<Vec<u8>> {
        let mut file = fs::File::open(root.join("_INGEST/state/journal.jsonl"))?;
        let length = file.metadata()?.len();
        file.seek(SeekFrom::Start(length.saturating_sub(64 * 1024)))?;
        let mut bytes = Vec::new();
        file.take(64 * 1024).read_to_end(&mut bytes)?;
        Ok(bytes)
    })();
    read.map(|bytes| {
        bytes
            .split(|b| *b == b'\n')
            .filter_map(|line| serde_json::from_slice(line).ok())
            .collect()
    })
    .unwrap_or_default()
}
fn instant(value: &str) -> Option<chrono::DateTime<chrono::FixedOffset>> {
    chrono::DateTime::parse_from_rfc3339(value).ok()
}
pub(super) fn read(root: &Path) -> Result<Option<IngestProgress>, String> {
    let primary = super::snapshot::read(&root.join("_INGEST/state/progress.json"));
    // A stale snapshot cannot confirm a current transfer. Let the lease and
    // manifest refresh independently instead of retaining old activity.
    if primary.as_ref().is_err_and(|e| e.kind() == std::io::ErrorKind::WouldBlock) {
        return Ok(None);
    }
    let primary_error = primary
        .as_ref()
        .err()
        .filter(|e| e.kind() != std::io::ErrorKind::NotFound)
        .map(|e| e.to_string());
    let mut progress = primary
        .ok()
        .and_then(|bytes| serde_json::from_slice::<IngestProgress>(&bytes).ok());
    let events = journal_tail(root);
    // When SMB denies replacement, the already durable append-only journal
    // carries the same measured snapshot. A partial final line is ignored.
    for event in &events {
        if let Some(value) = event.get("progress") {
            if let Ok(candidate) = serde_json::from_value::<IngestProgress>(value.clone()) {
                if progress
                    .as_ref()
                    .is_none_or(|old| instant(&candidate.updated_at) > instant(&old.updated_at))
                {
                    progress = Some(candidate);
                }
            }
        }
    }
    if root.join("_INGEST/state/writer.lock").exists()
        && !root.join("_INGEST/state/collector.lock").exists()
    {
        let mut finished = std::collections::HashSet::new();
        let mut closed_transfers = std::collections::HashSet::new();
        let mut current = None;
        for event in events.iter().rev() {
            match event.get("action").and_then(|v| v.as_str()) {
                Some("source_complete") => {
                    if let Some(s) = event.get("source").and_then(|v| v.as_str()) {
                        finished.insert(s.to_owned());
                    }
                }
                Some("transfer_completed") => {
                    if let Some(s) = event.get("temp_path").and_then(|v| v.as_str()) {
                        closed_transfers.insert(s.to_owned());
                    }
                }
                Some("source_started") => {
                    if let Some(source) = event.get("source").and_then(|v| v.as_str()) {
                        if !finished.contains(source) {
                            current = Some(source.to_owned());
                            break;
                        }
                    }
                }
                _ => {}
            }
        }
        if let Some(source) = current {
            let mut next = progress
                .unwrap_or_else(|| snapshot(root, "verifying", &source, 0, 0, 0, 0, Some(&[])));
            if next.source != source {
                next.file_size = 0;
                next.bytes_copied = 0;
                next.source = source.clone();
                next.phase = "verifying".into();
            }
            // Legacy totals describe one source at a time, never the batch.
            next.completed = 0;
            next.total = 0;
            let original_name = Path::new(&source).file_name();
            for event in events.iter().rev() {
                if event.get("action").and_then(|v| v.as_str()) != Some("transfer_started") {
                    continue;
                }
                let Some(temp) = event.get("temp_path").and_then(|v| v.as_str()) else {
                    continue;
                };
                if closed_transfers.contains(temp) {
                    continue;
                }
                let same_name = event
                    .get("inbox_path")
                    .and_then(|v| v.as_str())
                    .is_some_and(|path| Path::new(path).file_name() == original_name);
                let temp = Path::new(temp);
                if same_name
                    && temp.starts_with(root.join("_INGEST/sources"))
                    && is_ingest_temporary(temp)
                {
                    if let Ok(metadata) = fs::metadata(temp) {
                        let checking_finished_copy = next.phase == "verifying"
                            && event
                                .get("at")
                                .and_then(|v| v.as_str())
                                .and_then(instant)
                                .zip(instant(&next.updated_at))
                                .is_some_and(|(started, reported)| reported >= started);
                        if checking_finished_copy {
                            next.file_size = metadata.len();
                        } else {
                            next.phase = "collecting".into();
                        }
                        next.bytes_copied = if next.file_size > 0 {
                            metadata.len().min(next.file_size)
                        } else {
                            metadata.len()
                        };
                        next.updated_at = chrono::Utc::now().to_rfc3339();
                        break;
                    }
                }
            }
            progress = Some(next);
        } else if let Some(next) = progress.as_mut() {
            if finished.contains(&next.source) {
                next.phase = "complete".into();
            }
        }
    }
    // Older collectors can leave the final copying snapshot behind after
    // releasing their lease. Never present that retained history as live work.
    if !root.join("_INGEST/state/writer.lock").exists()
        && !root.join("_INGEST/state/collector.lock").exists()
    {
        if let Some(next) = progress.as_mut() {
            if ["collecting", "inventorying", "metadata", "verifying", "filing"].contains(&next.phase.as_str()) {
                let completed = events.iter().any(|event| {
                    event.get("action").and_then(|v| v.as_str()) == Some("source_complete")
                        && event.get("source").and_then(|v| v.as_str()) == Some(next.source.as_str())
                        && event.get("at").and_then(|v| v.as_str()).and_then(instant)
                            .zip(instant(&next.updated_at)).is_some_and(|(finished, reported)| finished >= reported)
                });
                next.phase = if completed { "complete" } else { "paused" }.into();
            }
        }
    }
    if progress.is_none() {
        if let Some(error) = primary_error {
            return Err(error);
        }
    }
    Ok(progress)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn released_legacy_import_uses_completion_evidence() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let lease = acquire_lease(root).unwrap();
        write_progress_detail(root,"collecting","F:/clip.mp4",1,1,100,100,Vec::new()).unwrap();
        append_journal(root,serde_json::json!({"action":"source_complete","source":"F:/clip.mp4","at":chrono::Utc::now().to_rfc3339()})).unwrap();
        drop(lease);
        assert_eq!(read(root).unwrap().unwrap().phase,"complete");
    }
    #[test]
    fn abandoned_import_is_paused_without_claiming_completion() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let lease = acquire_named_lease(root,"collector.lock").unwrap();
        write_progress_detail(root,"collecting","F:/clip.mp4",0,1,50,100,Vec::new()).unwrap();
        assert_eq!(read(root).unwrap().unwrap().phase,"collecting");
        drop(lease);
        let progress=read(root).unwrap().unwrap();
        assert_eq!(progress.phase,"paused");
        assert!(progress.completed_sources.is_empty());
        assert_eq!(progress.bytes_copied,50);
    }
    #[test]
    fn legacy_import_uses_live_partial_bytes_and_never_a_false_batch_total() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let _lease = acquire_lease(root).unwrap();
        let source = temp.path().join("Card/clip.mp4");
        let inbox = root.join("_INGEST/sources/batch/clip.mp4");
        fs::create_dir_all(inbox.parent().unwrap()).unwrap();
        let partial = inbox.with_extension(format!("{}.partial", Uuid::new_v4()));
        fs::write(&partial, vec![7u8; 75]).unwrap();
        write_progress_detail(
            root,
            "collecting",
            &source.to_string_lossy(),
            0,
            1,
            10,
            100,
            Vec::new(),
        )
        .unwrap();
        append_journal(
            root,
            serde_json::json!({"action":"source_started","source":source}),
        )
        .unwrap();
        append_journal(
            root,
            serde_json::json!({"action":"transfer_started","at":"2000-01-01T00:00:00+00:00","temp_path":partial,"inbox_path":inbox}),
        )
        .unwrap();
        let live = read(root).unwrap().unwrap();
        assert_eq!(live.bytes_copied, 75);
        assert_eq!(live.file_size, 100);
        assert_eq!(live.total, 0);
        fs::write(&partial, vec![7u8; 90]).unwrap();
        assert_eq!(read(root).unwrap().unwrap().bytes_copied, 90);
        assert_eq!(fs::read(&partial).unwrap().len(), 90);
        write_progress_detail(root,"verifying",&source.to_string_lossy(),0,1,0,0,Vec::new()).unwrap();
        let checking=read(root).unwrap().unwrap();
        assert_eq!(checking.phase,"verifying");assert_eq!(checking.file_size,90);

    }
    #[test]
    fn deferred_snapshot_survives_an_unreadable_or_stale_primary() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let _lease = acquire_named_lease(root, "collector.lock").unwrap();
        fs::write(root.join("_INGEST/state/progress.json"), b"invalid").unwrap();
        let next = snapshot(
            root,
            "collecting",
            "E:/current.mp4",
            4,
            9,
            50,
            100,
            Some(&[]),
        );
        append_journal(
            root,
            serde_json::json!({"action":"progress_update_deferred","progress":next}),
        )
        .unwrap();
        let live = read(root).unwrap().unwrap();
        assert_eq!(live.source, "E:/current.mp4");
        assert_eq!(live.bytes_copied, 50);
        assert_eq!(live.total, 9);
    }
}

#[cfg(test)]
#[test]
#[ignore = "Read-only inspection of PEPPER_LIVE_PROGRESS_ROOT; never changes media or state"]
fn reads_live_progress_without_writing() {
    let root = std::env::var("PEPPER_LIVE_PROGRESS_ROOT").expect("Set PEPPER_LIVE_PROGRESS_ROOT");
    let progress = read(Path::new(&root))
        .unwrap()
        .expect("Expected ingest progress");
    eprintln!(
        "Live ingest: phase={} source={} bytes={} size={} total={}",
        progress.phase, progress.source, progress.bytes_copied, progress.file_size, progress.total
    );
    assert!(progress.file_size == 0 || progress.bytes_copied <= progress.file_size);
}
