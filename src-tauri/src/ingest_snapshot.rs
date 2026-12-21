// Shared JSON is atomically replaced. On SMB a repeatedly reopened handle can
// still point at the previous file even after the directory lists its successor.
use std::{io, path::Path};

#[cfg(not(windows))]
pub(super) fn read(path: &Path) -> io::Result<Vec<u8>> {
    std::fs::read(path)
}

#[cfg(windows)]
pub(super) fn read(path: &Path) -> io::Result<Vec<u8>> {
    use std::{
        collections::HashMap,
        fs,
        io::Read,
        os::windows::fs::OpenOptionsExt,
        path::PathBuf,
        sync::{LazyLock, Mutex},
        time::{Duration, Instant},
    };
    // Stop reopening a known stale handle every poll, letting SMB release it.
    static RETRY: LazyLock<Mutex<HashMap<PathBuf, Instant>>> = LazyLock::new(Default::default);
    let stale = || {
        io::Error::new(
            io::ErrorKind::WouldBlock,
            "Waiting for current shared ingest state",
        )
    };
    {
        let mut retry = RETRY.lock().unwrap();
        retry.retain(|_, until| *until > Instant::now());
        if retry.contains_key(path) {
            return Err(stale());
        }
    }
    let open = |alternate: bool| -> io::Result<Vec<u8>> {
        let mut options = fs::OpenOptions::new();
        options.read(true);
        if alternate {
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
    };
    match open(false) {
        Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
            if let Ok(bytes) = open(true) {
                return Ok(bytes);
            }
            RETRY
                .lock()
                .unwrap()
                .insert(path.to_owned(), Instant::now() + Duration::from_secs(12));
            Err(stale())
        }
        result => result,
    }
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
