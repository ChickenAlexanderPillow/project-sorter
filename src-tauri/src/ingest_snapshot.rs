// Shared JSON is atomically replaced. On SMB a repeatedly reopened handle can
// still point at the previous file even after the directory lists its successor.
#[cfg(any(windows, test))]
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::Mutex,
    time::{Duration, Instant},
};
use std::{io, path::Path};

// Most replacements settle by the next workspace poll (750 ms). Persistent
// stale SMB handles still need a quiet interval in which to expire.
#[cfg(any(windows, test))]
#[derive(Default)]
struct SnapshotRetries(Mutex<HashMap<PathBuf, (Instant, Duration)>>);

#[cfg(any(windows, test))]
impl SnapshotRetries {
    fn read(
        &self,
        path: &Path,
        now: impl Fn() -> Instant,
        mut open: impl FnMut(bool) -> io::Result<Vec<u8>>,
    ) -> io::Result<Vec<u8>> {
        let stale = || {
            io::Error::new(
                io::ErrorKind::WouldBlock,
                "Waiting for current shared ingest state",
            )
        };
        let start = now();
        let previous = {
            let mut retries = self.0.lock().unwrap();
            // Discard abandoned projects and start a new incident at the shortest delay.
            retries.retain(|_, (until, _)| start < *until + Duration::from_secs(30));
            match retries.get(path) {
                Some((until, _)) if start < *until => return Err(stale()),
                entry => entry.copied(),
            }
        };
        // Never hold the shared mutex across filesystem calls.
        let result = match open(false) {
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => open(true).map_err(|_| stale()),
            other => other,
        };
        if result
            .as_ref()
            .is_err_and(|e| e.kind() == io::ErrorKind::WouldBlock)
        {
            let delay = previous.map_or(Duration::from_millis(500), |(_, last)| {
                (last * 2).min(Duration::from_secs(12))
            });
            self.0
                .lock()
                .unwrap()
                .insert(path.to_owned(), (now() + delay, delay));
        } else if previous.is_some() {
            let mut retries = self.0.lock().unwrap();
            if retries.get(path).copied() == previous {
                retries.remove(path);
            }
        }
        result
    }
}

#[cfg(not(windows))]
pub(super) fn read(path: &Path) -> io::Result<Vec<u8>> {
    std::fs::read(path)
}

#[cfg(windows)]
pub(super) fn read(path: &Path) -> io::Result<Vec<u8>> {
    use std::{fs, io::Read, os::windows::fs::OpenOptionsExt, sync::LazyLock};
    static RETRY: LazyLock<SnapshotRetries> = LazyLock::new(Default::default);
    RETRY.read(path, Instant::now, |alternate| {
        let mut options = fs::OpenOptions::new();
        options.read(true);
        if alternate {
            // Let a replacement finish before the second and final probe.
            std::thread::sleep(Duration::from_millis(40));
            // Request only read data, attributes and synchronize, with normal
            // delete sharing so the other PC can continue replacing snapshots.
            options.access_mode(0x00100081);
        }
        let mut file = options.open(path)?;
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes)?;
        let metadata = file.metadata()?;
        drop(file);
        validate(path, &metadata, bytes.len())?;
        Ok(bytes)
    })
}

#[cfg(any(windows, test))]
fn validate(path: &Path, handle: &std::fs::Metadata, length: usize) -> io::Result<()> {
    let parent = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    for entry in std::fs::read_dir(parent)? {
        let entry = entry?;
        if Some(entry.file_name().as_os_str()) != path.file_name() {
            continue;
        }
        let listed = entry.metadata()?;
        let timestamp = handle.modified()?;
        // A directory cache can lag a newly published handle too.
        if handle.len() == length as u64
            && (listed.modified()? < timestamp
                || (listed.modified()? == timestamp && listed.len() == handle.len()))
        {
            return Ok(());
        }
        break;
    }
    Err(io::Error::new(
        io::ErrorKind::WouldBlock,
        "Ingest snapshot was replaced",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn transient_replacement_can_recover_within_the_same_read() {
        let retries = SnapshotRetries::default();
        let path = Path::new("manifest.json");
        let mut probes = vec![];
        let bytes = retries
            .read(path, Instant::now, |alternate| {
                probes.push(alternate);
                if alternate {
                    Ok(b"current".to_vec())
                } else {
                    Err(io::ErrorKind::WouldBlock.into())
                }
            })
            .unwrap();
        assert_eq!(bytes, b"current");
        assert_eq!(probes, [false, true]);
        assert!(retries.0.lock().unwrap().is_empty());
    }

    #[test]
    fn stale_reads_back_off_per_file_and_reset_after_success() {
        let retries = SnapshotRetries::default();
        let path = Path::new("manifest.json");
        let mut now = Instant::now();
        let stale = |_| Err(io::ErrorKind::WouldBlock.into());
        let fresh = |_| Ok(b"current".to_vec());
        for ms in [500, 1000, 2000, 4000, 8000, 12000, 12000] {
            assert_eq!(
                retries.read(path, || now, stale).unwrap_err().kind(),
                io::ErrorKind::WouldBlock
            );
            now += Duration::from_millis(ms - 1);
            assert_eq!(
                retries
                    .read(path, || now, |_| panic!("premature open"))
                    .unwrap_err()
                    .kind(),
                io::ErrorKind::WouldBlock
            );
            assert!(retries
                .read(Path::new("selection.json"), || now, fresh)
                .is_ok());
            now += Duration::from_millis(1);
        }
        assert!(retries.read(path, || now, fresh).is_ok());
        assert!(retries.read(path, || now, stale).is_err());
        now += Duration::from_millis(750);
        assert!(retries.read(path, || now, fresh).is_ok());
    }

    #[test]
    fn rejects_replaced_handle_even_for_equal_length_assignment_changes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("manifest.json");
        std::fs::write(&path, "old").unwrap();
        filetime::set_file_mtime(&path, filetime::FileTime::from_unix_time(100, 0)).unwrap();
        let old = std::fs::File::open(&path).unwrap();
        std::fs::rename(&path, dir.path().join("old")).unwrap();
        std::fs::write(&path, "new").unwrap();
        assert_eq!(
            validate(&path, &old.metadata().unwrap(), 3)
                .unwrap_err()
                .kind(),
            io::ErrorKind::WouldBlock
        );
        assert_eq!(read(&path).unwrap(), b"new");
    }
}
