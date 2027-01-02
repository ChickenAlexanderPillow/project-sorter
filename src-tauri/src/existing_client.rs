//! Include client folders that Pepper did not create.
//! Listing or copying never moves or deletes the original folder.

use crate::workspace;
use serde::Serialize;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AddableProjectClient {
    pub name: String,
    pub path: String,
    pub season: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AddedExistingClient {
    pub status: String,
    pub name: String,
    pub path: String,
    pub source_path: String,
}

fn reserved_project_dir(name: &str) -> bool {
    name.eq_ignore_ascii_case(".pepper")
        || name.eq_ignore_ascii_case("_logs")
        || name.eq_ignore_ascii_case("_INGEST")
        || name.starts_with('.')
}

fn season_dir_name(name: &str) -> bool {
    name.to_ascii_uppercase().starts_with("SEASON ")
}

fn folder_name(path: &Path) -> Result<String, String> {
    path.file_name()
        .and_then(|value| value.to_str())
        .filter(|name| !name.is_empty())
        .map(str::to_string)
        .ok_or_else(|| "Client folder name is invalid".into())
}

fn valid_client_folder_name(name: &str) -> bool {
    Path::new(name).components().count() == 1
        && !name.trim().is_empty()
        && !name.chars().any(|character| {
            matches!(character, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*')
                || character.is_control()
        })
        && !name.ends_with('.')
        && !name.ends_with(' ')
        && !reserved_project_dir(name)
        && !name.starts_with(".pepper-client-setup-")
}

fn project_seasons(root: &Path) -> Result<Vec<String>, String> {
    let mut seasons = Vec::new();
    for entry in fs::read_dir(root).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        if entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false) && season_dir_name(&name) {
            seasons.push(name);
        }
    }
    seasons.sort_by(|left, right| right.cmp(left));
    Ok(seasons)
}

fn latest_season(root: &Path) -> Result<String, String> {
    project_seasons(root)?
        .into_iter()
        .max_by(|left, right| {
            let left_n = left.get(6..).and_then(|value| value.trim().parse::<u32>().ok()).unwrap_or(0);
            let right_n = right.get(6..).and_then(|value| value.trim().parse::<u32>().ok()).unwrap_or(0);
            left_n.cmp(&right_n).then_with(|| left.cmp(right))
        })
        .ok_or_else(|| "Create a season before adding a client to this project.".into())
}

fn inferred_client_type(project_root: &Path, folder_name: &str, requested: Option<&str>) -> Option<String> {
    if let Some(requested) = requested.map(str::trim).filter(|value| !value.is_empty()) {
        return Some(requested.to_string());
    }
    let upper = folder_name.to_ascii_uppercase();
    if let Ok(Some(config)) = workspace::load_for_project(project_root) {
        if let Some(kind) = config.client_types.iter().find(|item| {
            upper.ends_with(&format!("_{}", workspace::folder_suffix(item)))
        }) {
            return Some(kind.id.clone());
        }
    }
    folder_name
        .rsplit_once('_')
        .map(|(_, suffix)| suffix.to_string())
        .filter(|suffix| !suffix.is_empty())
}

fn write_client_metadata_if_missing(client_root: &Path, client_type: Option<&str>) -> Result<(), String> {
    let metadata_path = client_root.join(".pepper-client.json");
    if metadata_path.exists() {
        return Ok(());
    }
    let folder = folder_name(client_root)?;
    let identity_name = folder
        .rsplit_once('_')
        .map(|(base, _)| base)
        .filter(|base| !base.is_empty())
        .unwrap_or(&folder)
        .replace('_', " ");
    let metadata = serde_json::json!({
        "schema_version": 1,
        "identity": {
            "companies": [{ "id": uuid::Uuid::new_v4().to_string(), "name": identity_name }],
            "people": []
        },
        "client_type": client_type,
        "sponsored": false
    });
    fs::write(
        &metadata_path,
        serde_json::to_vec_pretty(&metadata).map_err(|error| error.to_string())?,
    )
    .map_err(|error| format!("Could not mark this folder as a Pepper client: {error}"))
}

fn copy_dir_preserving_source(source: &Path, dest: &Path) -> Result<(), String> {
    fs::create_dir(dest).map_err(|error| format!("Could not prepare the copied client folder: {error}"))?;
    for entry in fs::read_dir(source).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let file_type = entry.file_type().map_err(|error| error.to_string())?;
        if file_type.is_symlink() {
            continue;
        }
        let from = entry.path();
        let to = dest.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir_preserving_source(&from, &to)?;
        } else if file_type.is_file() {
            fs::copy(&from, &to).map_err(|error| format!("Could not copy {}: {error}", from.display()))?;
        }
    }
    Ok(())
}

fn in_project_client_location(project_root: &Path, client_path: &Path, seasons_enabled: bool) -> Result<bool, String> {
    let parent = client_path
        .parent()
        .ok_or("Client folder is unavailable")?;
    if parent == project_root {
        let name = folder_name(client_path)?;
        if seasons_enabled && season_dir_name(&name) {
            return Err("Choose a client folder, not a season folder.".into());
        }
        return Ok(true);
    }
    if seasons_enabled {
        if let Some(season_parent) = parent.parent() {
            if season_parent == project_root {
                let season_name = folder_name(parent)?;
                if season_dir_name(&season_name) {
                    return Ok(true);
                }
            }
        }
    }
    if client_path.starts_with(project_root) {
        return Err("Choose the client folder itself, inside this project or elsewhere on disk.".into());
    }
    Ok(false)
}

pub fn list_addable_project_clients(project_root: &Path) -> Result<Vec<AddableProjectClient>, String> {
    if !project_root.is_dir() {
        return Err("Project folder is unavailable.".into());
    }
    let seasons_enabled = workspace::season_support_available(project_root).unwrap_or(false);
    let mut clients = Vec::new();
    let mut consider = |path: PathBuf, season: Option<String>| {
        if !path.is_dir() {
            return;
        }
        let Some(name) = path.file_name().and_then(|value| value.to_str()).map(str::to_string) else {
            return;
        };
        if reserved_project_dir(&name) || name.starts_with("XX") || (seasons_enabled && season.is_none() && season_dir_name(&name)) {
            return;
        }
        if path.join(".pepper-client.json").is_file() {
            return;
        }
        clients.push(AddableProjectClient {
            name,
            path: path.to_string_lossy().to_string(),
            season,
        });
    };
    for entry in fs::read_dir(project_root).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        consider(entry.path(), None);
    }
    if seasons_enabled {
        for season in project_seasons(project_root)? {
            let season_path = project_root.join(&season);
            for entry in fs::read_dir(&season_path).map_err(|error| error.to_string())? {
                let entry = entry.map_err(|error| error.to_string())?;
                consider(entry.path(), Some(season.clone()));
            }
        }
    }
    clients.sort_by(|left, right| left.name.to_lowercase().cmp(&right.name.to_lowercase()));
    Ok(clients)
}

pub fn add_existing_project_client(
    project_root: &Path,
    client_path: &Path,
    client_type: Option<&str>,
    copy_if_outside: bool,
) -> Result<AddedExistingClient, String> {
    let canonical_project = project_root
        .canonicalize()
        .map_err(|error| format!("Project folder is unavailable: {error}"))?;
    let canonical_client = client_path
        .canonicalize()
        .map_err(|error| format!("Client folder is unavailable: {error}"))?;
    if !canonical_client.is_dir() {
        return Err("Choose a client folder.".into());
    }
    if canonical_client == canonical_project {
        return Err("Choose a client folder, not the project folder.".into());
    }
    let name = folder_name(&canonical_client)?;
    if !valid_client_folder_name(&name) {
        return Err("Choose a valid client folder name.".into());
    }
    if name.starts_with("XX") {
        return Err("This folder is marked as not a client.".into());
    }

    let seasons_enabled = workspace::season_support_available(&canonical_project).unwrap_or(false);
    let inside = in_project_client_location(&canonical_project, &canonical_client, seasons_enabled)?;
    let inferred_type = inferred_client_type(&canonical_project, &name, client_type);

    if inside {
        write_client_metadata_if_missing(&canonical_client, inferred_type.as_deref())?;
        return Ok(AddedExistingClient {
            status: "listed".into(),
            name,
            path: canonical_client.to_string_lossy().to_string(),
            source_path: canonical_client.to_string_lossy().to_string(),
        });
    }

    let destination_parent = if seasons_enabled {
        canonical_project.join(latest_season(&canonical_project)?)
    } else {
        canonical_project.clone()
    };
    let destination = destination_parent.join(&name);
    if !copy_if_outside {
        return Ok(AddedExistingClient {
            status: "needsCopy".into(),
            name: name.clone(),
            path: destination.to_string_lossy().to_string(),
            source_path: canonical_client.to_string_lossy().to_string(),
        });
    }
    match fs::symlink_metadata(&destination) {
        Ok(_) => {
            return Err("A folder with this name is already in the project. The original folder was left unchanged.".into());
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(format!("Could not inspect the project destination: {error}")),
    }
    if destination_parent.starts_with(&canonical_client) || canonical_client.starts_with(&destination) {
        return Err("Choose a client folder outside this project destination.".into());
    }

    let stage = destination_parent.join(format!(".pepper-client-setup-{}", uuid::Uuid::new_v4()));
    let copy_result = copy_dir_preserving_source(&canonical_client, &stage).and_then(|()| {
        write_client_metadata_if_missing(&stage, inferred_type.as_deref())?;
        fs::rename(&stage, &destination).map_err(|error| {
            format!("Could not add the copied client folder; the original folder remains unchanged: {error}")
        })
    });
    if let Err(error) = copy_result {
        let _ = fs::remove_dir_all(&stage);
        return Err(error);
    }
    if !canonical_client.is_dir() {
        return Err("The original client folder is no longer available.".into());
    }
    Ok(AddedExistingClient {
        status: "copied".into(),
        name,
        path: destination.to_string_lossy().to_string(),
        source_path: canonical_client.to_string_lossy().to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn write_file(path: &Path, contents: &str) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, contents).unwrap();
    }

    #[test]
    fn lists_unmarked_season_folders_without_changing_them() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("8_Mariya Meets");
        let hidden = project.join("SEASON 1").join("Legacy Guest");
        write_file(&hidden.join("notes.txt"), "keep me");
        fs::create_dir_all(project.join("SEASON 1").join("Guest_MARIYAMEETS")).unwrap();

        let listed = list_addable_project_clients(&project).unwrap();
        assert_eq!(listed.iter().map(|client| client.name.as_str()).collect::<Vec<_>>(), vec!["Guest_MARIYAMEETS", "Legacy Guest"]);
        assert_eq!(listed[1].season.as_deref(), Some("SEASON 1"));
        assert_eq!(fs::read_to_string(hidden.join("notes.txt")).unwrap(), "keep me");
        assert!(!hidden.join(".pepper-client.json").exists());
        assert!(project.join("SEASON 1").join("Guest_MARIYAMEETS").is_dir());
    }

    #[test]
    fn listing_an_in_project_folder_keeps_original_files() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("1_Event");
        let client = project.join("Walk In Client");
        write_file(&client.join("01_MEDIA").join("clip.mov"), "footage");

        let added = add_existing_project_client(&project, &client, Some("SOCIAL"), false).unwrap();
        assert_eq!(added.status, "listed");
        assert_eq!(fs::read_to_string(client.join("01_MEDIA").join("clip.mov")).unwrap(), "footage");
        assert!(client.join(".pepper-client.json").is_file());
        assert!(client.is_dir());
    }

    #[test]
    fn outside_folder_requires_copy_confirmation_and_keeps_original() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("1_Event");
        fs::create_dir_all(&project).unwrap();
        let original = temp.path().join("Archive").join("Old Client");
        write_file(&original.join("keep.txt"), "original");

        let preview = add_existing_project_client(&project, &original, Some("HUDDLE"), false).unwrap();
        assert_eq!(preview.status, "needsCopy");
        assert!(!project.join("Old Client").exists());
        assert_eq!(fs::read_to_string(original.join("keep.txt")).unwrap(), "original");

        let copied = add_existing_project_client(&project, &original, Some("HUDDLE"), true).unwrap();
        assert_eq!(copied.status, "copied");
        assert_eq!(fs::read_to_string(original.join("keep.txt")).unwrap(), "original");
        assert_eq!(
            fs::read_to_string(project.join("Old Client").join("keep.txt")).unwrap(),
            "original"
        );
        assert!(original.is_dir());
        assert!(project.join("Old Client").join(".pepper-client.json").is_file());
    }
}
