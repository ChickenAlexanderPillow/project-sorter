use serde::{Deserialize, Serialize};
use std::{
    fs, io,
    path::{Path, PathBuf},
};
use tauri::Manager;

/// Folder that holds the Premiere templates used to create client projects.
/// Windows keeps the existing NAS paths when no setting is saved.
pub(crate) const DEFAULT_TEMPLATES_FOLDER: &str = if cfg!(windows) {
    r"Z:\The Huddle\Templates"
} else {
    "/Volumes/The Huddle/Templates"
};
pub(crate) const STANDARD_TEMPLATE_RELATIVE: &str =
    r"Copied_Huddle Master Template 2026_4K_2\Huddle Master Template 2026_4K_2.prproj";
pub(crate) const VIDEO_CALL_TEMPLATE_RELATIVE: &str = r"Copied_Huddle Master Template Scenes Switching 2026 4K_1\Huddle Master Template Scenes Switching 2026 4K_1.prproj";

const SETTINGS_FILE: &str = "premiere-templates.json";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum TemplateKind {
    Standard,
    VideoCall,
}

impl TemplateKind {
    fn parse(value: &str) -> Result<Self, String> {
        match value {
            "standard" | "premiere_standard" => Ok(Self::Standard),
            "video_call" | "premiere_video_call" => Ok(Self::VideoCall),
            _ => Err("Choose the standard or video-call Premiere template.".into()),
        }
    }

    fn relative(self) -> &'static str {
        match self {
            Self::Standard => STANDARD_TEMPLATE_RELATIVE,
            Self::VideoCall => VIDEO_CALL_TEMPLATE_RELATIVE,
        }
    }

    fn default_source(self) -> String {
        match self {
            Self::Standard => crate::site_defaults::template_standard(),
            Self::VideoCall => crate::site_defaults::template_video_call(),
        }
    }

    fn file_name(self) -> &'static str {
        self.relative()
            .rsplit(['/', '\\'])
            .next()
            .unwrap_or(self.relative())
    }
}

#[derive(Debug, Serialize, Deserialize, Default)]
struct StoredTemplates {
    #[serde(default)]
    location: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PremiereTemplatesStatus {
    location: String,
    saved_location: Option<String>,
    default_location: String,
    using_default: bool,
    folder_exists: bool,
    standard_path: String,
    video_call_path: String,
    standard_exists: bool,
    video_call_exists: bool,
}

fn settings_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|error| error.to_string())?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir.join(SETTINGS_FILE))
}

pub(crate) fn load_saved_location(path: &Path) -> Result<Option<String>, String> {
    match fs::read(path) {
        Ok(bytes) => {
            let stored: StoredTemplates = serde_json::from_slice(&bytes).map_err(|error| {
                format!("Saved Premiere templates location is invalid: {error}")
            })?;
            Ok(stored
                .location
                .map(|value| value.trim().to_string())
                .filter(|value| !value.is_empty()))
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!(
            "Could not read the Premiere templates location: {error}"
        )),
    }
}

pub(crate) fn save_location(path: &Path, location: Option<&str>) -> Result<Option<String>, String> {
    let location = location.map(str::trim).filter(|value| !value.is_empty());
    if let Some(location) = location {
        validate_location(location)?;
        let folder = PathBuf::from(location);
        if folder.exists() && !folder.is_dir() {
            return Err("Choose a folder for Premiere templates.".into());
        }
        if !folder.exists() {
            fs::create_dir_all(&folder).map_err(|error| {
                format!("Could not create the Premiere templates folder: {error}")
            })?;
        }
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let stored = StoredTemplates {
        location: location.map(str::to_string),
    };
    fs::write(
        path,
        serde_json::to_vec_pretty(&stored).map_err(|error| error.to_string())?,
    )
    .map_err(|error| format!("Could not save the Premiere templates location: {error}"))?;
    Ok(location.map(str::to_string))
}

pub(crate) fn saved_location(app: &tauri::AppHandle) -> Result<Option<String>, String> {
    load_saved_location(&settings_path(app)?)
}

fn validate_location(location: &str) -> Result<(), String> {
    if location.chars().any(char::is_control) {
        return Err("Choose a valid Premiere templates folder.".into());
    }
    if Path::new(location)
        .components()
        .any(|part| matches!(part, std::path::Component::ParentDir))
    {
        return Err("Choose a Premiere templates folder without parent-directory segments.".into());
    }
    if is_absolute_location(location) {
        Ok(())
    } else {
        Err("Choose an absolute folder for Premiere templates.".into())
    }
}

fn is_absolute_location(location: &str) -> bool {
    if Path::new(location).is_absolute() {
        return true;
    }
    if !cfg!(windows) {
        return false;
    }
    let bytes = location.as_bytes();
    let windows_drive = bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'\\' || bytes[2] == b'/');
    windows_drive || location.starts_with(r"\\") || location.starts_with("//")
}

fn join_relative(folder: &Path, relative: &str) -> PathBuf {
    let mut path = folder.to_path_buf();
    for part in relative.split(['/', '\\']).filter(|part| !part.is_empty()) {
        path.push(part);
    }
    path
}

pub(crate) fn templates_folder(saved: Option<&str>) -> PathBuf {
    saved
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(DEFAULT_TEMPLATES_FOLDER))
}

pub(crate) fn fallback_template_path(saved: Option<&str>, kind: TemplateKind) -> PathBuf {
    match saved.map(str::trim).filter(|value| !value.is_empty()) {
        None => PathBuf::from(kind.default_source()),
        Some(folder) => resolve_in_folder(Path::new(folder), kind),
    }
}

fn resolve_in_folder(folder: &Path, kind: TemplateKind) -> PathBuf {
    let nested = join_relative(folder, kind.relative());
    if nested.is_file() {
        return nested;
    }
    let flat = folder.join(kind.file_name());
    if flat.is_file() {
        return flat;
    }
    nested
}

pub(crate) fn status_for(saved: Option<&str>) -> PremiereTemplatesStatus {
    let using_default = saved
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .is_none();
    let folder = templates_folder(saved);
    let standard = fallback_template_path(saved, TemplateKind::Standard);
    let video_call = fallback_template_path(saved, TemplateKind::VideoCall);
    PremiereTemplatesStatus {
        location: folder.to_string_lossy().into_owned(),
        saved_location: saved
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string),
        default_location: DEFAULT_TEMPLATES_FOLDER.to_string(),
        using_default,
        folder_exists: folder.is_dir(),
        standard_path: standard.to_string_lossy().into_owned(),
        video_call_path: video_call.to_string_lossy().into_owned(),
        standard_exists: standard.is_file(),
        video_call_exists: video_call.is_file(),
    }
}

pub(crate) fn upload_template(
    saved: Option<&str>,
    kind: TemplateKind,
    source: &Path,
) -> Result<PathBuf, String> {
    if !source.is_file() {
        return Err("Choose an existing Premiere project file.".into());
    }
    let extension = source
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("");
    if !extension.eq_ignore_ascii_case("prproj") {
        return Err("Upload a Premiere project (.prproj) template.".into());
    }
    if fs::metadata(source).map(|meta| meta.len()).unwrap_or(0) == 0 {
        return Err("The Premiere template is empty.".into());
    }
    let folder = templates_folder(saved);
    fs::create_dir_all(&folder)
        .map_err(|error| format!("Could not open the Premiere templates folder: {error}"))?;
    let destination = join_relative(&folder, kind.relative());
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("Could not prepare the Premiere templates folder: {error}"))?;
    }
    fs::copy(source, &destination).map_err(|error| {
        format!(
            "Could not copy the Premiere template into {}: {error}",
            destination.display()
        )
    })?;
    Ok(destination)
}

#[tauri::command]
pub async fn get_premiere_templates_location(
    app: tauri::AppHandle,
) -> Result<PremiereTemplatesStatus, String> {
    crate::background::run(move || {
        let saved = saved_location(&app)?;
        Ok(status_for(saved.as_deref()))
    })
    .await?
}

#[tauri::command]
pub async fn set_premiere_templates_location(
    app: tauri::AppHandle,
    location: Option<String>,
) -> Result<PremiereTemplatesStatus, String> {
    crate::background::run(move || {
        let path = settings_path(&app)?;
        let saved = save_location(&path, location.as_deref())?;
        Ok(status_for(saved.as_deref()))
    })
    .await?
}

#[tauri::command]
pub async fn upload_premiere_template(
    app: tauri::AppHandle,
    kind: String,
    source_path: String,
) -> Result<PremiereTemplatesStatus, String> {
    crate::background::run(move || {
        let saved = saved_location(&app)?;
        upload_template(
            saved.as_deref(),
            TemplateKind::parse(&kind)?,
            Path::new(&source_path),
        )?;
        Ok(status_for(saved.as_deref()))
    })
    .await?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unsaved_location_keeps_the_platform_template_paths() {
        struct Restore(Option<String>, Option<String>);
        impl Drop for Restore {
            fn drop(&mut self) {
                match &self.0 {
                    Some(value) => std::env::set_var("PEPPER_TEMPLATE_STANDARD", value),
                    None => std::env::remove_var("PEPPER_TEMPLATE_STANDARD"),
                }
                match &self.1 {
                    Some(value) => std::env::set_var("PEPPER_TEMPLATE_VIDEO_CALL", value),
                    None => std::env::remove_var("PEPPER_TEMPLATE_VIDEO_CALL"),
                }
            }
        }

        let _lock = crate::site_defaults::TEST_ENV_LOCK
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let _restore = Restore(
            std::env::var("PEPPER_TEMPLATE_STANDARD").ok(),
            std::env::var("PEPPER_TEMPLATE_VIDEO_CALL").ok(),
        );
        std::env::remove_var("PEPPER_TEMPLATE_STANDARD");
        std::env::remove_var("PEPPER_TEMPLATE_VIDEO_CALL");
        let standard = crate::site_defaults::HUDDLE_TEMPLATE_STANDARD;
        let video_call = crate::site_defaults::HUDDLE_TEMPLATE_VIDEO_CALL;
        assert_eq!(
            fallback_template_path(None, TemplateKind::Standard),
            PathBuf::from(standard)
        );
        assert_eq!(
            fallback_template_path(Some("  "), TemplateKind::VideoCall),
            PathBuf::from(video_call)
        );
        let status = status_for(None);
        assert!(status.using_default);
        assert_eq!(status.location, DEFAULT_TEMPLATES_FOLDER);
        assert_eq!(status.standard_path, standard);
        assert_eq!(status.video_call_path, video_call);
    }

    #[test]
    fn custom_folder_resolves_nested_and_flat_premiere_templates() {
        let temp = tempfile::tempdir().unwrap();
        let nested = join_relative(temp.path(), STANDARD_TEMPLATE_RELATIVE);
        fs::create_dir_all(nested.parent().unwrap()).unwrap();
        fs::write(&nested, b"standard").unwrap();
        let flat = temp.path().join(TemplateKind::VideoCall.file_name());
        fs::write(&flat, b"call").unwrap();
        let saved = temp.path().to_string_lossy();
        assert_eq!(
            fallback_template_path(Some(&saved), TemplateKind::Standard),
            nested
        );
        assert_eq!(
            fallback_template_path(Some(&saved), TemplateKind::VideoCall),
            flat
        );
    }

    #[test]
    fn upload_copies_a_premiere_template_into_the_configured_folder() {
        let temp = tempfile::tempdir().unwrap();
        let source = temp.path().join("Mine.prproj");
        fs::write(&source, b"uploaded").unwrap();
        let folder = temp.path().join("Templates");
        fs::create_dir(&folder).unwrap();
        let saved = folder.to_string_lossy();
        let copied = upload_template(Some(&saved), TemplateKind::Standard, &source).unwrap();
        assert_eq!(copied, join_relative(&folder, STANDARD_TEMPLATE_RELATIVE));
        assert_eq!(fs::read(&copied).unwrap(), b"uploaded");
        assert_eq!(
            fallback_template_path(Some(&saved), TemplateKind::Standard),
            copied
        );
    }

    #[test]
    fn upload_rejects_non_premiere_files() {
        let temp = tempfile::tempdir().unwrap();
        let source = temp.path().join("notes.txt");
        fs::write(&source, b"nope").unwrap();
        let folder = temp.path().to_string_lossy();
        assert!(upload_template(Some(&folder), TemplateKind::Standard, &source).is_err());
    }

    #[test]
    fn saving_a_location_round_trips_and_clearing_restores_the_default() {
        let temp = tempfile::tempdir().unwrap();
        let settings = temp.path().join("premiere-templates.json");
        let folder = temp.path().join("My Templates");
        let saved = save_location(&settings, Some(folder.to_str().unwrap())).unwrap();
        assert_eq!(saved.as_deref(), folder.to_str());
        assert!(folder.is_dir());
        assert_eq!(
            load_saved_location(&settings).unwrap().as_deref(),
            folder.to_str()
        );
        save_location(&settings, Some("")).unwrap();
        assert_eq!(load_saved_location(&settings).unwrap(), None);
        assert!(save_location(&settings, Some("relative/templates")).is_err());
    }
}
