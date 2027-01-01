use serde::Serialize;
use std::path::Path;

#[derive(Serialize)]
pub struct NasStorage {
    pub network: bool,
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub available_bytes: u64,
}

#[tauri::command]
pub async fn nas_get_storage(path: String) -> Result<NasStorage, String> {
    tauri::async_runtime::spawn_blocking(move || storage_for_path(Path::new(&path)))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(windows)]
fn storage_for_path(path: &Path) -> Result<NasStorage, String> {
    use std::os::windows::ffi::OsStrExt;
    let text: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let (mut available, mut total) = (0u64, 0u64);
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetDiskFreeSpaceExW(path: *const u16, available: *mut u64, total: *mut u64, total_free: *mut u64) -> i32;
    }
    if unsafe { GetDiskFreeSpaceExW(text.as_ptr(), &mut available, &mut total, std::ptr::null_mut()) } == 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(NasStorage {
        network: crate::premiere_health::is_network_path(path),
        total_bytes: total,
        used_bytes: total.saturating_sub(available),
        available_bytes: available,
    })
}

#[cfg(unix)]
fn storage_for_path(path: &Path) -> Result<NasStorage, String> {
    use std::os::unix::ffi::OsStrExt;
    let text = std::ffi::CString::new(path.as_os_str().as_bytes()).map_err(|error| error.to_string())?;
    let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(text.as_ptr(), &mut stat) } != 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    let total_bytes = stat.f_blocks as u64 * stat.f_frsize as u64;
    let available_bytes = stat.f_bavail as u64 * stat.f_frsize as u64;
    let total_free = stat.f_bfree as u64 * stat.f_frsize as u64;
    Ok(NasStorage {
        network: crate::premiere_health::is_network_path(path),
        total_bytes,
        used_bytes: total_bytes.saturating_sub(total_free),
        available_bytes,
    })
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn local_folders_are_not_reported_as_network_storage() {
        let local = tempfile::tempdir().unwrap();
        let storage = storage_for_path(local.path()).unwrap();
        assert!(!storage.network);
        assert!(storage.total_bytes > 0);
    }
}
