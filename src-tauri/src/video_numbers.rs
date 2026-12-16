use super::{replace_client_metadata, ClientIdentity};
use std::{
    collections::HashMap,
    fs,
    io::{ErrorKind, Write},
    path::Path,
};

pub fn company_token(identity: &ClientIdentity) -> String {
    identity
        .companies
        .iter()
        .map(|c| c.name.trim())
        .collect::<Vec<_>>()
        .join(" & ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join("_")
}

// One shared high-water mark per company and type, scoped to this project/season.
// Reserve before staging so two PCs cannot pick the same destination.
pub fn reserve(parent: &Path, base: &str, kind: &str) -> Result<(String, u32), String> {
    let suffix = format!("_{}", kind.to_uppercase());
    let original = format!("{base}{suffix}");
    let key = original.to_lowercase();
    let lock_path = parent.join(".pepper-video-numbers.lock");
    let lock = fs::File::create_new(&lock_path).map_err(|e| {
        format!("Cannot reserve a video number. Retry when other changes finish ({e})")
    })?;
    let result = (|| {
        let path = parent.join(".pepper-video-numbers.json");
        let mut counts: HashMap<String, u32> = match fs::read(&path) {
            Ok(data) => {
                serde_json::from_slice(&data).map_err(|e| format!("Invalid video numbers: {e}"))?
            }
            Err(e) if e.kind() == ErrorKind::NotFound => HashMap::new(),
            Err(e) => return Err(e.to_string()),
        };
        let mut last = counts.get(&key).copied().unwrap_or(0);
        // A company can end in a year. Skip occupied names without treating
        // arbitrary numeric suffixes as video numbers.
        let occupied = fs::read_dir(parent)
            .map_err(|e| e.to_string())?
            .map(|item| item.map(|entry| entry.file_name().to_string_lossy().to_lowercase()))
            .collect::<std::io::Result<std::collections::HashSet<_>>>()
            .map_err(|e| e.to_string())?;
        let (destination, number) = loop {
            let n = last
                .checked_add(1)
                .ok_or("No more video numbers available")?;
            let name = if n == 1 {
                original.clone()
            } else {
                format!("{base}_{n:02}{suffix}")
            };
            if !occupied.contains(&name.to_lowercase()) {
                break (name, n);
            }
            last = n;
        };
        counts.insert(key, number);
        let temp = parent.join(format!(".pepper-numbers-{}.tmp", uuid::Uuid::new_v4()));
        let data = serde_json::to_vec(&counts).map_err(|e| e.to_string())?;
        let mut file = fs::File::create_new(&temp).map_err(|e| e.to_string())?;
        let written = file
            .write_all(&data)
            .and_then(|_| file.sync_all())
            .map_err(|e| e.to_string());
        drop(file);
        if let Err(e) = written.and_then(|_| replace_client_metadata(&temp, &path)) {
            let _ = fs::remove_file(temp);
            return Err(e);
        }
        Ok((destination, number))
    })();
    drop(lock);
    let _ = fs::remove_file(lock_path);
    result
}
