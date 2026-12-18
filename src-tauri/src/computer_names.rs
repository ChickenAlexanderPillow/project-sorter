use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
};
use uuid::Uuid;

#[derive(Serialize, Deserialize, Default)]
pub struct ComputerNames {
    pub machine: String,
    pub names: BTreeMap<String, String>,
}
pub(crate) fn machine() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "unknown".into())
}
fn read_names(root: &Path) -> Result<BTreeMap<String, String>, String> {
    match fs::read(root.join(".pepper/computer-names.json")) {
        Ok(data) => serde_json::from_slice(&data)
            .map_err(|e| format!("Could not read computer display names: {e}")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(BTreeMap::new()),
        Err(error) => Err(error.to_string()),
    }
}
#[tauri::command]
pub async fn computer_names_load(workspace_root: String) -> Result<ComputerNames, String> {
    crate::background::run(move || {
        Ok(ComputerNames {
            machine: machine(),
            names: read_names(Path::new(&workspace_root))?,
        })
    })
    .await?
}
struct NamesLock(PathBuf);
impl Drop for NamesLock {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}
fn save(root: &Path, machine_name: &str, display_name: &str) -> Result<ComputerNames, String> {
    let machine_name = machine_name.trim().to_uppercase();
    let display_name = display_name.trim();
    if machine_name.is_empty()
        || machine_name.len() > 128
        || machine_name
            .chars()
            .any(|c| !c.is_ascii_alphanumeric() && !matches!(c, '-' | '_' | '.'))
    {
        return Err("Enter a valid computer name.".into());
    }
    if display_name.is_empty()
        || display_name.chars().count() > 80
        || display_name.chars().any(char::is_control)
    {
        return Err("Enter a display name of up to 80 characters.".into());
    }
    let root = root
        .canonicalize()
        .map_err(|e| format!("Workspace is unavailable: {e}"))?;
    let metadata = root.join(".pepper");
    fs::create_dir_all(&metadata).map_err(|e| e.to_string())?;
    if !metadata
        .canonicalize()
        .map_err(|e| e.to_string())?
        .starts_with(&root)
    {
        return Err("Workspace metadata must stay inside the workspace.".into());
    }
    let lock_path = metadata.join("computer-names.lock");
    let _lock_file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&lock_path)
        .map_err(|e| {
            format!("Computer names are being updated, or the workspace cannot be written: {e}")
        })?;
    drop(_lock_file);
    let _lock = NamesLock(lock_path);
    let mut names = read_names(&root)?;
    names.retain(|key, _| !key.eq_ignore_ascii_case(&machine_name));
    names.insert(machine_name, display_name.to_owned());
    let path = metadata.join("computer-names.json");
    let temporary = metadata.join(format!("computer-names.{}.tmp", Uuid::new_v4()));
    let result = (|| {
        let mut file = fs::File::create(&temporary).map_err(|e| e.to_string())?;
        serde_json::to_writer_pretty(&mut file, &names).map_err(|e| e.to_string())?;
        file.write_all(b"\n").map_err(|e| e.to_string())?;
        file.sync_all().map_err(|e| e.to_string())?;
        drop(file);
        crate::workspace::atomic_replace(&temporary, &path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result?;
    Ok(ComputerNames {
        machine: machine(),
        names,
    })
}
#[tauri::command]
pub async fn computer_name_save(
    workspace_root: String,
    machine_name: String,
    display_name: String,
) -> Result<ComputerNames, String> {
    crate::background::run(move || save(Path::new(&workspace_root), &machine_name, &display_name))
        .await?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn names_are_shared_and_updating_one_keeps_the_other() {
        let root = tempfile::tempdir().unwrap();
        save(root.path(), "desktop-m9ag1qb", "Medina").unwrap();
        save(root.path(), "DESKTOP-CALLUM", "Callum").unwrap();
        save(root.path(), "desktop-callum", "Callum edited").unwrap();
        let names = read_names(root.path()).unwrap();
        assert_eq!(names["DESKTOP-M9AG1QB"], "Medina");
        assert_eq!(names["DESKTOP-CALLUM"], "Callum edited");
        assert_eq!(names.len(), 2);
        assert!(!root.path().join(".pepper/computer-names.lock").exists());
    }
    #[test]
    fn invalid_edits_preserve_existing_configuration() {
        let root = tempfile::tempdir().unwrap();
        save(root.path(), "DESKTOP-CALLUM", "Callum").unwrap();
        assert!(save(root.path(), "DESKTOP-CALLUM", " ").is_err());
        assert!(save(root.path(), "../elsewhere", "Bad").is_err());
        assert_eq!(read_names(root.path()).unwrap()["DESKTOP-CALLUM"], "Callum");
    }
}
