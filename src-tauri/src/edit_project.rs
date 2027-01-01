use crate::{
    client_files, client_project_filename, ensure_client_destination_dir, premiere_templates,
    workspace,
};
use crate::premiere_templates::TemplateKind;
use std::{
    collections::HashMap,
    fs, io,
    path::{Path, PathBuf},
};

/// New clients and existing clients share the same Premiere template policy.
pub(crate) fn template_source(
    project: &Path,
    config: &workspace::WorkspaceConfig,
    kind: &workspace::WorkspaceClientType,
    huddle_template: Option<&str>,
    mappings: &HashMap<String, String>,
    templates_location: Option<&str>,
) -> Result<Option<PathBuf>, String> {
    if !workspace::type_has_output(kind, "premiere") {
        return Ok(None);
    }
    let options = kind
        .feature_options
        .get("premiere_project")
        .filter(|o| !o.is_empty());
    let video_call = (options.is_some() || workspace::interview_choice_enabled(kind))
        && huddle_template == Some("VIDEO_CALL");
    let resource_id = workspace::premiere_resource_for_choice(kind, huddle_template);
    let (option, resource, kind_fallback, label) = if video_call || resource_id == "premiere_video_call" {
        (
            "video_call",
            "premiere_video_call",
            TemplateKind::VideoCall,
            "Video call",
        )
    } else {
        (
            "standard",
            "premiere_standard",
            TemplateKind::Standard,
            "Standard",
        )
    };
    let default = premiere_templates::fallback_template_path(templates_location, kind_fallback);
    if options.is_some_and(|allowed| !allowed.iter().any(|id| id == option)) {
        return Err("This client type does not support the selected Premiere template".into());
    }
    let shared = config
        .resources
        .iter()
        .find(|item| item.id == resource)
        .and_then(|item| item.relative_path.as_ref())
        .and_then(|path| project.parent().map(|root| workspace::join_relative(root, path)));
    let local = mappings.get(resource).map(PathBuf::from);
    let beside_share = project.parent().and_then(|workspace| workspace.parent()).map(|share| {
        let relative = default
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("template.prproj");
        let folder = default
            .parent()
            .and_then(|parent| parent.file_name())
            .and_then(|name| name.to_str())
            .unwrap_or("Templates");
        share.join("Templates").join(folder).join(relative)
    });
    let saved_location = templates_location.map(str::trim).filter(|value| !value.is_empty());
    let candidates = if saved_location.is_some() {
        [shared, local, Some(default), beside_share]
    } else {
        [shared, local, beside_share, Some(default)]
    };
    candidates.into_iter().flatten()
        .find(|path| path.is_file()).map(Some)
        .ok_or_else(|| format!("The local Premiere template for '{label}' is unresolved. Map it in Workspace settings on this computer."))
}

#[tauri::command]
pub async fn create_client_edit_project(
    app: tauri::AppHandle,
    project_root: String,
    client_path: String,
    resource_mappings: HashMap<String, String>,
) -> Result<String, String> {
    let templates_location = premiere_templates::saved_location(&app)?;
    crate::background::run(move || {
        create(
            Path::new(&project_root),
            Path::new(&client_path),
            &resource_mappings,
            templates_location.as_deref(),
        )
    })
    .await?
}

fn create(
    project: &Path,
    client: &Path,
    mappings: &HashMap<String, String>,
    templates_location: Option<&str>,
) -> Result<String, String> {
    if !project.is_absolute() || !client.is_absolute() || !client.is_dir() {
        return Err("Choose an existing client in this project.".into());
    }
    let name = client
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|name| !name.starts_with(['.', '_']) && !name.starts_with("XX"))
        .ok_or("Choose a client folder.")?;
    let root = project.canonicalize().map_err(|e| e.to_string())?;
    let real = client.canonicalize().map_err(|e| e.to_string())?;
    let parent = real.parent().ok_or("Choose a client in this project.")?;
    let nested = parent != root;
    if !real.starts_with(&root)
        || real == root
        || (nested && parent.parent() != Some(root.as_path()))
    {
        return Err("Choose a client in the selected project.".into());
    }
    if crate::is_link_or_reparse(&fs::symlink_metadata(client).map_err(|e| e.to_string())?) {
        return Err("The client folder cannot be a link.".into());
    }
    let metadata = match fs::read(client.join(".pepper-client.json")) {
        Ok(bytes) => {
            serde_json::from_slice::<serde_json::Value>(&bytes).map_err(|e| e.to_string())?
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => serde_json::Value::Null,
        Err(e) => return Err(e.to_string()),
    };
    let config = workspace::load_for_project(project)?;
    let legacy = config.is_none();
    let config = config.unwrap_or_else(|| workspace::starter("", vec![], vec![], String::new()));
    let kind = if let Some(id) = metadata["client_type"].as_str() {
        workspace::client_type(&config, id)
    } else {
        config
            .client_types
            .iter()
            .filter(|kind| {
                name.to_ascii_lowercase()
                    .ends_with(&format!("_{}", kind.id.to_ascii_lowercase()))
            })
            .max_by_key(|kind| kind.id.len())
    }
    .ok_or("This client's type is unknown. Check the workspace settings.")?;
    if !legacy
        && !workspace::profile_for_project(&config, project).is_some_and(|profile| {
            profile
                .allowed_client_type_ids
                .iter()
                .any(|id| id.eq_ignore_ascii_case(&kind.id))
        })
    {
        return Err("This client type is not allowed by the project's shared profile".into());
    }
    if nested
        && !(kind.features.iter().any(|f| f == "seasons")
            && crate::mariya_meets_seasons(project)?
                .iter()
                .any(|season| root.join(season) == parent))
    {
        return Err("Choose a client in a supported season.".into());
    }
    let source = template_source(
        project,
        &config,
        kind,
        metadata["huddle_template"].as_str(),
        mappings,
        templates_location,
    )?
    .ok_or("Premiere projects are not enabled for this client type.")?;
    let folder = workspace::join_relative(
        client,
        &workspace::destination_for_client(client, "edit")?.unwrap_or_else(|| "02_EDIT".into()),
    );
    ensure_client_destination_dir(client, &folder)?;
    if client_files::has_edit_project(client)? {
        return Err("This client already has an editing project.".into());
    }
    let dest = folder.join(client_project_filename(name));
    // A partially copied template must never appear in the list or replace a racing writer.
    let mut file =
        fs::File::open(&source).map_err(|e| format!("Cannot open the Premiere template: {e}"))?;
    let mut temp = tempfile::NamedTempFile::new_in(&folder).map_err(|e| e.to_string())?;
    let length = file.metadata().map_err(|e| e.to_string())?.len();
    if length == 0 || io::copy(&mut file, temp.as_file_mut()).map_err(|e| e.to_string())? != length
    {
        return Err("The Premiere template is empty or changed while copying.".into());
    }
    temp.as_file().sync_all().map_err(|e| e.to_string())?;
    temp.persist_noclobber(&dest)
        .map_err(|e| format!("Could not create {}: {}", dest.display(), e.error))?;
    Ok(dest.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uses_shared_video_call_template_and_saved_edit_folder() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("1_Event");
        let client = project.join("Guest_HUDDLE");
        fs::create_dir_all(&client).unwrap();
        let root = temp.path().to_string_lossy();
        let projects = workspace::projects_from_filesystem(temp.path()).unwrap();
        let mut config = workspace::starter(&root, projects, vec![], "Test".into());
        config
            .resources
            .iter_mut()
            .find(|item| item.id == "premiere_video_call")
            .unwrap()
            .relative_path = Some("Templates/call.prproj".into());
        fs::create_dir(temp.path().join("Templates")).unwrap();
        fs::write(temp.path().join("Templates/call.prproj"), b"call").unwrap();
        workspace::save(&root, config, None, None).unwrap();
        fs::write(client.join(".pepper-client.json"), br#"{"client_type":"HUDDLE","huddle_template":"VIDEO_CALL","folder_destinations":{"edit":"Work/Edit"}}"#).unwrap();
        let path = create(&project, &client, &HashMap::new(), None).unwrap();
        let dest = client.join("Work/Edit/Guest.prproj");
        assert_eq!(Path::new(&path), dest);
        assert_eq!(fs::read(&dest).unwrap(), b"call");
        fs::write(&dest, b"existing").unwrap();
        assert!(create(&project, &client, &HashMap::new(), None).is_err());
        assert_eq!(fs::read(dest).unwrap(), b"existing");
    }

    struct RestoreTemplate(Option<String>);

    impl Drop for RestoreTemplate {
        fn drop(&mut self) {
            match &self.0 {
                Some(value) => std::env::set_var("PEPPER_TEMPLATE_STANDARD", value),
                None => std::env::remove_var("PEPPER_TEMPLATE_STANDARD"),
            }
        }
    }

    #[test]
    fn configured_site_template_is_used_when_no_mapping_is_set() {
        let _lock = crate::site_defaults::TEST_ENV_LOCK
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let _restore = RestoreTemplate(std::env::var("PEPPER_TEMPLATE_STANDARD").ok());
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("1_Event");
        fs::create_dir_all(&project).unwrap();
        let template = temp.path().join("site-standard.prproj");
        fs::write(&template, b"site-standard").unwrap();
        std::env::set_var("PEPPER_TEMPLATE_STANDARD", &template);
        let root = temp.path().to_string_lossy();
        let projects = workspace::projects_from_filesystem(temp.path()).unwrap();
        let config = workspace::starter(&root, projects, vec![], "Test".into());
        let kind = workspace::client_type(&config, "exhibitor").unwrap();
        assert_eq!(
            template_source(&project, &config, kind, None, &HashMap::new(), None).unwrap(),
            Some(template)
        );
    }

    #[test]
    fn legacy_client_uses_local_standard_template_and_rejects_other_projects() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("1_Event");
        let client = project.join("Guest_PRODUCT");
        let template = temp.path().join("Standard.prproj");
        let mappings = HashMap::from([(
            "premiere_standard".to_string(),
            template.to_string_lossy().into_owned(),
        )]);
        fs::write(&template, b"standard").unwrap();
        fs::create_dir_all(&client).unwrap();
        let other = client.join("02_EDIT/Cuts/Other.aep");
        fs::create_dir_all(other.parent().unwrap()).unwrap();
        fs::write(&other, b"existing").unwrap();
        assert!(create(&project, &client, &mappings, None).is_err());
        assert_eq!(fs::read(other).unwrap(), b"existing");
        let eligible = project.join("Interview_EXHIBITOR");
        fs::create_dir(&eligible).unwrap();
        let path = create(&project, &eligible, &mappings, None).unwrap();
        assert_eq!(fs::read(path).unwrap(), b"standard");
        for path in [
            project.join("Other_SOCIAL"),
            temp.path().join("Outside_PRODUCT"),
        ] {
            fs::create_dir(&path).unwrap();
            assert!(create(&project, &path, &mappings, None).is_err());
            assert!(!path.join("02_EDIT").exists());
        }
    }

    #[test]
    fn copies_premiere_template_from_the_configured_templates_folder() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("1_Event");
        let client = project.join("Interview_EXHIBITOR");
        fs::create_dir_all(&client).unwrap();
        let templates = temp.path().join("Templates");
        let source = templates
            .join("Copied_Huddle Master Template 2026_4K_2")
            .join("Huddle Master Template 2026_4K_2.prproj");
        fs::create_dir_all(source.parent().unwrap()).unwrap();
        fs::write(&source, b"from-folder").unwrap();
        let path = create(
            &project,
            &client,
            &HashMap::new(),
            Some(templates.to_str().unwrap()),
        )
        .unwrap();
        assert_eq!(fs::read(path).unwrap(), b"from-folder");
    }
}
