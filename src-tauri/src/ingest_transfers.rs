//! A single project collector owns the queue, progress and stop boundary.
//! Workers only share the short manifest commit and never run on the same disk.
use super::*;
use std::collections::HashMap;
use std::sync::{mpsc, LazyLock, Mutex};
use std::time::Duration;

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Transfer {
    source: String,
    phase: String,
    bytes_copied: u64,
    file_size: u64,
}

#[cfg(windows)]
fn physical_disk(path: &Path) -> Option<u32> {
    use std::os::windows::{
        ffi::{OsStrExt, OsStringExt},
        fs::OpenOptionsExt,
        io::AsRawHandle,
    };
    use windows::{
        core::PCWSTR,
        Win32::{
            Foundation::HANDLE,
            Storage::FileSystem::{
                GetVolumeNameForVolumeMountPointW, GetVolumePathNameW,
                IOCTL_VOLUME_GET_VOLUME_DISK_EXTENTS,
            },
            System::{Ioctl::VOLUME_DISK_EXTENTS, IO::DeviceIoControl},
        },
    };
    let canonical = path.canonicalize().ok()?;
    let name: Vec<_> = canonical.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut mount = vec![0u16; 32768];
    let mut volume = [0u16; 64];
    // Both input paths are NUL terminated. Query only the local volume's topology.
    unsafe {
        GetVolumePathNameW(PCWSTR(name.as_ptr()), &mut mount).ok()?;
        GetVolumeNameForVolumeMountPointW(PCWSTR(mount.as_ptr()), &mut volume).ok()?;
    }
    let end = volume.iter().position(|&v| v == 0)?.checked_sub(1)?;
    let device = std::ffi::OsString::from_wide(&volume[..end]);
    let file = fs::OpenOptions::new()
        .access_mode(0)
        .read(true)
        .open(device)
        .ok()?;
    let mut extents = VOLUME_DISK_EXTENTS::default();
    let mut bytes = 0;
    // The synchronous query writes into a single-extent buffer. Spanned volumes,
    // mapped shares and permissions failures all fall back to exclusive copying.
    unsafe {
        DeviceIoControl(
            HANDLE(file.as_raw_handle()),
            IOCTL_VOLUME_GET_VOLUME_DISK_EXTENTS,
            None,
            0,
            Some(std::ptr::addr_of_mut!(extents).cast()),
            std::mem::size_of_val(&extents) as u32,
            Some(&mut bytes),
            None,
        )
        .ok()?;
    }
    (extents.NumberOfDiskExtents == 1 && bytes as usize >= std::mem::size_of_val(&extents))
        .then_some(extents.Extents[0].DiskNumber)
}

#[cfg(not(windows))]
fn physical_disk(_: &Path) -> Option<u32> {
    None
}

struct Job {
    source: String,
    disk: Option<u32>,
    size: u64,
}
fn jobs(sources: Vec<String>, disk: fn(&Path) -> Option<u32>) -> Vec<Job> {
    let mut dirs = HashMap::new();
    sources
        .into_iter()
        .map(|source| {
            let path = Path::new(&source);
            let size = fs::metadata(path).map_or(0, |m| m.len());
            let disk = if size == 0 || path.is_symlink() {
                None
            } else {
                *dirs
                    .entry(path.parent().unwrap_or(path).to_owned())
                    .or_insert_with(|| disk(path))
            };
            Job { source, disk, size }
        })
        .collect()
}

fn next(pending: &[Job], running: &[Job]) -> Option<usize> {
    match running {
        [] => (!pending.is_empty()).then_some(0),
        [active] if active.disk.is_some() => pending
            .iter()
            .position(|job| job.disk.is_some() && job.disk != active.disk),
        _ => None,
    }
}

pub(super) enum Event {
    Add(Vec<String>, mpsc::Sender<Result<bool, String>>),
    Update(Transfer),
    Done(String, Result<(), String>),
}
type Sender = mpsc::Sender<Event>;
static ACTIVE: LazyLock<Mutex<HashMap<PathBuf, Sender>>> = LazyLock::new(Default::default);

pub(super) fn append(root: &Path, sources: Vec<String>) -> Result<bool, String> {
    let sender = ACTIVE.lock().unwrap().get(root).cloned();
    let Some(sender) = sender else {
        return Ok(false);
    };
    let (tx, rx) = mpsc::channel();
    if sender.send(Event::Add(sources, tx)).is_err() {
        return Ok(false);
    }
    // If the last file finished concurrently, the caller retains a follow-up batch.
    rx.recv().unwrap_or(Ok(false))
}

pub(super) fn update(tx: &Sender, phase: &str, source: &str, bytes: u64, size: u64) {
    let _ = tx.send(Event::Update(Transfer {
        source: source.into(),
        phase: phase.into(),
        bytes_copied: bytes,
        file_size: size,
    }));
}

fn publish(root: &Path, active: &[Transfer], done: &[String], total: usize) {
    let first = active.first();
    let mut p = live_progress::snapshot(
        root,
        first.map_or("collecting", |f| &f.phase),
        first.map_or("", |f| &f.source),
        done.len(),
        total,
        first.map_or(0, |f| f.bytes_copied),
        first.map_or(0, |f| f.file_size),
        Some(done),
    );
    p.transfers = active.to_vec();
    if let Err(error) = save_progress(root, &p) {
        let _ = append_journal(
            root,
            serde_json::json!({"action":"progress_update_deferred",
            "at":p.updated_at,"error":error,"progress":p}),
        );
    }
}

pub(super) fn run(
    root: &Path,
    sources: Vec<String>,
    lease: &WriterLease,
) -> Result<Manifest, String> {
    run_with(root, sources, lease, physical_disk)
}

fn run_with(
    root: &Path,
    mut sources: Vec<String>,
    lease: &WriterLease,
    disk: fn(&Path) -> Option<u32>,
) -> Result<Manifest, String> {
    let inbox = root.join("_INGEST/sources");
    fs::create_dir_all(&inbox).map_err(|e| e.to_string())?;
    backfill_recording_metadata(root, &mut read_manifest(root)?, lease)?;
    let mut pending = jobs(sources.clone(), disk);
    let mut running = Vec::<Job>::new();
    let mut active = Vec::<Transfer>::new();
    let mut done = Vec::new();
    let mut error = None;
    let mut dispatch = true;
    let mut last_progress = None::<std::time::Instant>;
    let (tx, rx) = mpsc::channel();
    ACTIVE.lock().unwrap().insert(root.to_owned(), tx.clone());
    let stop = root.join("_INGEST/state/stop-request");
    std::thread::scope(|scope| {
        loop {
            // Poll the shared stop marker before dispatch, not for every byte update.
            let stopped = dispatch
                && retry_network_io(|| stop.try_exists()).unwrap_or_else(|e| {
                    error = Some(e.to_string());
                    true
                });
            if dispatch && error.is_none() && !stopped {
                if let Some(i) = next(&pending, &running) {
                    let job = pending.remove(i);
                    if let Some(other) = running.first() {
                        // Reserve both complete files conservatively. Wait for the first
                        // to finish if there is only room for a single transfer.
                        let required = job.size.saturating_add(other.size);
                        if !available_space(&inbox).is_ok_and(|free| required <= free - free / 20) {
                            pending.insert(i, job);
                        } else {
                            start(scope, root, lease, &tx, &mut running, job);
                            continue;
                        }
                    } else {
                        start(scope, root, lease, &tx, &mut running, job);
                        continue;
                    }
                }
            }
            if running.is_empty() {
                break;
            }
            dispatch = false;
            match rx.recv_timeout(Duration::from_secs(2)) {
                Ok(Event::Add(more, ack)) => {
                    if stopped || error.is_some() {
                        let _ = ack.send(Ok(false));
                        continue;
                    }
                    let known = sources
                        .iter()
                        .map(|s| s.to_lowercase())
                        .collect::<std::collections::HashSet<_>>();
                    let more: Vec<_> = more
                        .into_iter()
                        .filter(|s| !known.contains(&s.to_lowercase()))
                        .collect();
                    let result = session::extend_session(root, &more).map(|_| {
                        sources.extend_from_slice(&more);
                        pending.extend(jobs(more, disk));

                        true
                    });
                    dispatch = true;
                    let _ = ack.send(result);
                }
                Ok(Event::Update(mut entry)) => {
                    let previous_count = active.len();
                    if let Some(old) = active.iter_mut().find(|f| f.source == entry.source) {
                        if entry.phase == "verifying" && entry.file_size == 0 {
                            entry.bytes_copied = old.bytes_copied;
                            entry.file_size = old.file_size;
                        }
                        *old = entry;
                    } else {
                        active.push(entry);
                    }
                    if previous_count == active.len()
                        && last_progress
                            .is_some_and(|last| last.elapsed() < Duration::from_millis(150))
                    {
                        continue;
                    }
                }
                Ok(Event::Done(path, result)) => {
                    dispatch = true;
                    running.retain(|j| j.source != path);
                    active.retain(|f| f.source != path);
                    match result {
                        Ok(()) => done.push(path),
                        Err(e) => {
                            error.get_or_insert(format!("{}: {e}", path));
                        }
                    }
                }
                Err(_) => {
                    if let Err(e) = lease.heartbeat() {
                        error = Some(e);
                    }
                    // A long hash/readback may be the last phase change for a while.
                }
            }
            publish(root, &active, &done, sources.len());
            last_progress = Some(std::time::Instant::now());
        }
    });
    ACTIVE.lock().unwrap().remove(root);
    drop(rx);
    if let Some(e) = error {
        return Err(e);
    }
    read_manifest(root)
}

fn start<'s, 'env: 's>(
    scope: &'s std::thread::Scope<'s, 'env>,
    root: &'env Path,
    lease: &'env WriterLease,
    tx: &Sender,
    running: &mut Vec<Job>,
    job: Job,
) {
    let source = job.source.clone();
    running.push(job);
    let tx = tx.clone();
    scope.spawn(move || {
        let result = std::panic::catch_unwind(|| {
            collect_files(root, vec![source.clone()], lease, Some(&tx)).map(|_| ())
        })
        .unwrap_or_else(|_| Err("Transfer worker stopped unexpectedly".into()));
        let _ = tx.send(Event::Done(source, result));
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn separate_disks_only_and_at_most_two() {
        let job = |disk| Job {
            disk,
            size: 1,
            source: String::new(),
        };
        let pending = [job(Some(1)), job(None), job(Some(2))];
        assert_eq!(next(&pending, &[]), Some(0));
        assert_eq!(next(&pending, &[job(Some(1))]), Some(2));
        assert_eq!(next(&pending, &[job(None)]), None);
        assert_eq!(next(&pending, &[job(Some(1)), job(Some(2))]), None);
        assert_eq!(next(&pending[..2], &[job(Some(1))]), None);
    }

    #[cfg(windows)]
    #[test]
    fn local_disk_probe() {
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join("disk.wav");
        fs::write(&file, b"probe").unwrap();
        eprintln!("temporary volume disk: {:?}", physical_disk(&file));
        assert_eq!(physical_disk(&file), physical_disk(temp.path()));
    }

    #[cfg(windows)]
    #[test]
    fn transient_network_error_is_retried_but_permission_denial_is_not() {
        let mut calls = 0;
        retry_network_io(|| {
            calls += 1;
            if calls == 1 {
                Err(std::io::Error::from_raw_os_error(59))
            } else {
                Ok(())
            }
        })
        .unwrap();
        assert_eq!(calls, 2);
        let _: Result<(), _> = retry_network_io(|| {
            calls += 1;
            Err(std::io::Error::from_raw_os_error(5))
        });
        assert_eq!(calls, 3);
    }

    #[cfg(windows)]
    #[test]
    fn recovery_cannot_take_a_live_lease_even_with_old_timestamp() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let lease = acquire_named_lease(root, "collector.lock").unwrap();
        lease
            .handle
            .as_ref()
            .unwrap()
            .set_modified(std::time::UNIX_EPOCH)
            .unwrap();
        assert!(ingest_recover_stale_lease_sync(root.to_string_lossy().into_owned()).is_err());
        assert_eq!(fs::read_to_string(&lease.path).unwrap(), lease.owner);
        drop(lease);
        assert!(!root.join("_INGEST/state/collector.lock").exists());
    }

    #[test]
    fn unavailable_project_does_not_become_an_empty_import() {
        let temp = tempfile::tempdir().unwrap();
        let missing = temp.path().join("offline");
        assert!(read_manifest(&missing).is_err());
        assert!(read_source_plan(&missing).is_err());
        assert!(read_lease_status(&missing.to_string_lossy()).is_err());
    }

    #[test]
    fn append_during_copy_and_stop_with_two_verified_commits() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("project");
        let lease = acquire_named_lease(&root, "collector.lock").unwrap();
        let files: Vec<_> = ["a/first.wav", "a/next.wav", "b/second.wav"]
            .iter()
            .map(|name| {
                let path = temp.path().join(name);
                fs::create_dir_all(path.parent().unwrap()).unwrap();
                fs::write(&path, b"identical recording").unwrap();
                path.to_string_lossy().into_owned()
            })
            .collect();
        let initial = files[..2].to_vec();
        session::publish_session(&root, &initial).unwrap();
        let writer = acquire_lease(&root).unwrap();
        let wait = |count| {
            let deadline = std::time::Instant::now() + Duration::from_secs(12);
            loop {
                if let Ok(Some(p)) = live_progress::read(&root) {
                    if p.transfers.len() == count
                        && p.transfers
                            .iter()
                            .all(|t| t.phase == "verifying" && t.bytes_copied > 0)
                    {
                        assert!(p.completed_sources.is_empty());
                        return;
                    }
                }
                if std::time::Instant::now() > deadline {
                    panic!("timed out waiting for {count} transfers");
                }
                std::thread::sleep(Duration::from_millis(20));
            }
        };
        std::thread::scope(|scope| {
            let handle = scope.spawn(|| {
                run_with(&root, initial, &lease, |path| {
                    Some(if path.ends_with("second.wav") { 2 } else { 1 })
                })
            });
            let writer = writer;
            wait(1);
            assert!(append(&root, vec![files[2].clone()]).unwrap());
            wait(2);
            assert_eq!(
                session::read_session(&root).unwrap().unwrap().sources.len(),
                3
            );
            fs::write(root.join("_INGEST/state/stop-request"), b"stop").unwrap();
            let plan = SourcePlan {
                revision: "edited".into(),
                sources: vec![serde_json::json!({
                    "path":files[2],"assignment":{"paths":["Client"],"names":["Client"]}
                })],
            };
            decisions::write_plan(&root, &plan).unwrap();
            drop(writer);
            let data = handle.join().unwrap().unwrap();
            assert_eq!(data.files.len(), 2);
            assert_eq!(
                data.files
                    .iter()
                    .find(|f| f.source == files[2])
                    .unwrap()
                    .client_paths,
                ["Client"]
            );
            assert!(data
                .files
                .iter()
                .all(|f| f.status == "Verified" && f.source != files[1]));
            assert_eq!(data.files[1].duplicate_of.as_ref(), Some(&data.files[0].id));
            assert_eq!(
                live_progress::read(&root)
                    .unwrap()
                    .unwrap()
                    .completed_sources
                    .len(),
                2
            );
        });
        drop(lease);
        let resumed = collect_sync(root.to_string_lossy().into_owned(), files.clone()).unwrap();
        assert_eq!(resumed.files.len(), 3);
        for file in files {
            assert_eq!(fs::read(file).unwrap(), b"identical recording");
        }
    }
}
