//! Type recipes, starter packs, and version-1 workspace inference.

use super::{
    WorkspaceChoice, WorkspaceClientType, WorkspaceConfig, WorkspaceFolderTemplate, WorkspaceOutput,
    WorkspaceProfile, WorkspaceProject, WorkspaceResource,
};
use serde::Deserialize;
use std::collections::{BTreeMap, HashSet};

pub const OUTPUT_IDS: [&str; 12] = [
    "premiere",
    "seasons",
    "booking",
    "interview_choice",
    "studio_session",
    "approval",
    "clips",
    "final",
    "thumbnail",
    "delivery_copy",
    "social",
    "reporting",
];

const HUDDLE_PACK: &str = include_str!("../resources/workspace-packs/huddle.json");
const GENERIC_PACK: &str = include_str!("../resources/workspace-packs/generic.json");

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspacePack {
    pub pack_id: String,
    pub display_name: String,
    #[serde(default)]
    pub project_show_names: Vec<String>,
    pub client_types: Vec<WorkspaceClientType>,
    pub profiles: Vec<WorkspaceProfile>,
    pub folder_templates: Vec<WorkspaceFolderTemplate>,
    pub resources: Vec<WorkspaceResource>,
    #[serde(default)]
    pub assign_profiles: Vec<PackAssignment>,
    #[serde(default)]
    pub default_profile_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackAssignment {
    pub name_contains: String,
    pub profile_id: String,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspacePackSummary {
    pub pack_id: String,
    pub display_name: String,
}

pub fn pack_summaries() -> Vec<WorkspacePackSummary> {
    ["huddle", "generic"]
        .into_iter()
        .filter_map(|id| load_pack(id).ok())
        .map(|pack| WorkspacePackSummary {
            pack_id: pack.pack_id,
            display_name: pack.display_name,
        })
        .collect()
}

pub fn load_pack(pack_id: &str) -> Result<WorkspacePack, String> {
    let raw = match pack_id.trim().to_ascii_lowercase().as_str() {
        "" | "huddle" => HUDDLE_PACK,
        "generic" => GENERIC_PACK,
        other => return Err(format!("Unknown workspace pack '{other}'")),
    };
    serde_json::from_str(raw).map_err(|error| format!("Workspace pack is invalid: {error}"))
}

pub fn starter_from_pack(
    pack_id: &str,
    root: &str,
    projects: Vec<WorkspaceProject>,
    project_show_names: Vec<String>,
    display_name: String,
) -> Result<WorkspaceConfig, String> {
    let pack = load_pack(pack_id)?;
    let mut profiles = pack.profiles.clone();
    let default_profile = if pack.default_profile_id.trim().is_empty() {
        profiles
            .first()
            .map(|profile| profile.id.clone())
            .unwrap_or_else(|| "standard".into())
    } else {
        pack.default_profile_id.clone()
    };
    for project in &projects {
        let name = project.name.to_ascii_lowercase();
        let profile_id = pack
            .assign_profiles
            .iter()
            .find(|rule| name.contains(&rule.name_contains.to_ascii_lowercase()))
            .map(|rule| rule.profile_id.clone())
            .unwrap_or_else(|| default_profile.clone());
        if let Some(profile) = profiles.iter_mut().find(|item| item.id == profile_id) {
            profile.project_ids.push(project.id.clone());
        }
    }
    let show_names = if project_show_names.is_empty() {
        pack.project_show_names.clone()
    } else {
        project_show_names
    };
    let mut client_types = pack.client_types;
    for item in &mut client_types {
        normalize_type(item);
    }
    Ok(WorkspaceConfig {
        schema_version: 2,
        revision: 0,
        content_hash: String::new(),
        workspace_id: uuid::Uuid::new_v4().to_string(),
        display_name: if display_name.trim().is_empty() {
            std::path::Path::new(root)
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("Pepper workspace")
                .to_string()
        } else {
            display_name
        },
        pack_id: Some(pack.pack_id),
        projects,
        project_show_names: show_names,
        client_types,
        profiles,
        folder_templates: pack.folder_templates,
        resources: pack.resources,
    })
}

pub fn infer_loaded_config(config: &mut WorkspaceConfig) {
    if config.pack_id.as_deref().unwrap_or("").trim().is_empty() {
        config.pack_id = Some("huddle".into());
    }
    for item in &mut config.client_types {
        if item.folder_suffix.trim().is_empty() {
            item.folder_suffix = item.id.to_ascii_uppercase();
        }
        if item.outputs.is_empty() {
            item.outputs = infer_outputs(item);
        }
        if item.choices.is_empty() {
            item.choices = infer_choices(item);
        }
        normalize_type(item);
    }
}

pub fn prepare_for_save(config: &mut WorkspaceConfig) {
    infer_loaded_config(config);
    config.schema_version = 2;
    if config.pack_id.as_deref().unwrap_or("").trim().is_empty() {
        config.pack_id = Some("huddle".into());
    }
}

pub fn output_enabled(output: Option<&WorkspaceOutput>) -> bool {
    output.is_some_and(|item| item.enabled)
}

pub fn type_output<'a>(kind: &'a WorkspaceClientType, id: &str) -> Option<&'a WorkspaceOutput> {
    kind.outputs.get(id)
}

pub fn type_has_output(kind: &WorkspaceClientType, id: &str) -> bool {
    output_enabled(type_output(kind, id))
        || match id {
            "premiere" => kind.features.iter().any(|feature| feature == "premiere_project"),
            "seasons" => kind.features.iter().any(|feature| feature == "seasons"),
            "social" => kind.features.iter().any(|feature| feature == "social_project"),
            "reporting" => kind.features.iter().any(|feature| feature == "reporting"),
            _ => false,
        }
}

pub fn profile_output_enabled(
    profile: Option<&WorkspaceProfile>,
    kind: &WorkspaceClientType,
    output_id: &str,
) -> bool {
    if let Some(profile) = profile {
        if let Some(override_value) = profile.output_overrides.get(output_id) {
            return override_value.enabled;
        }
    }
    type_has_output(kind, output_id)
}

pub fn folder_suffix(kind: &WorkspaceClientType) -> String {
    if kind.folder_suffix.trim().is_empty() {
        kind.id.to_ascii_uppercase()
    } else {
        kind.folder_suffix.trim().to_ascii_uppercase()
    }
}

pub fn configured_suffixes(config: &WorkspaceConfig) -> Vec<String> {
    let mut suffixes: Vec<String> = config.client_types.iter().map(folder_suffix).collect();
    suffixes.sort_by(|left, right| right.len().cmp(&left.len()).then_with(|| left.cmp(right)));
    suffixes.dedup();
    suffixes
}

pub fn choice_stored_value(kind: &WorkspaceClientType, stored_or_option: &str) -> Option<String> {
    for choice in &kind.choices {
        for option in &choice.options {
            let stored = option
                .stored_value
                .as_deref()
                .filter(|value| !value.trim().is_empty())
                .unwrap_or(option.id.as_str());
            if stored.eq_ignore_ascii_case(stored_or_option) || option.id.eq_ignore_ascii_case(stored_or_option)
            {
                return Some(stored.to_string());
            }
        }
    }
    None
}

pub fn interview_choice<'a>(kind: &'a WorkspaceClientType) -> Option<&'a WorkspaceChoice> {
    let output = type_output(kind, "interview_choice")?;
    if !output.enabled {
        return None;
    }
    let choice_id = output.choice_id.as_deref().unwrap_or("");
    kind.choices
        .iter()
        .find(|choice| choice.id.eq_ignore_ascii_case(choice_id))
        .or_else(|| kind.choices.first())
}

pub fn studio_session_applies(kind: &WorkspaceClientType, stored_choice: Option<&str>) -> bool {
    let Some(output) = type_output(kind, "studio_session") else {
        return kind.id.eq_ignore_ascii_case("huddle")
            && stored_choice.is_some_and(|value| value.eq_ignore_ascii_case("VIDEO_CALL"));
    };
    if !output.enabled {
        return false;
    }
    let Some(applies) = &output.applies_to else {
        return true;
    };
    let Some(choice) = kind
        .choices
        .iter()
        .find(|choice| choice.id.eq_ignore_ascii_case(&applies.choice_id))
    else {
        return false;
    };
    let Some(stored) = stored_choice else {
        return false;
    };
    choice.options.iter().any(|option| {
        applies.option_ids.iter().any(|id| id.eq_ignore_ascii_case(&option.id))
            && (option.id.eq_ignore_ascii_case(stored)
                || option
                    .stored_value
                    .as_deref()
                    .is_some_and(|value| value.eq_ignore_ascii_case(stored)))
    })
}

pub fn premiere_resource_for_choice(kind: &WorkspaceClientType, stored_choice: Option<&str>) -> String {
    let output = type_output(kind, "premiere");
    if let (Some(output), Some(stored)) = (output, stored_choice) {
        if let Some(choice) = interview_choice(kind).or_else(|| kind.choices.first()) {
            if let Some(option) = choice.options.iter().find(|option| {
                option.id.eq_ignore_ascii_case(stored)
                    || option
                        .stored_value
                        .as_deref()
                        .is_some_and(|value| value.eq_ignore_ascii_case(stored))
            }) {
                if let Some(resource) = output.template_by_choice.get(&option.id) {
                    return resource.clone();
                }
            }
        }
        if stored.eq_ignore_ascii_case("VIDEO_CALL") {
            if let Some(resource) = output.template_by_choice.get("video_call") {
                return resource.clone();
            }
            return "premiere_video_call".into();
        }
    }
    "premiere_standard".into()
}

pub fn validate_recipes(config: &WorkspaceConfig) -> Result<(), String> {
    let resources: HashSet<&str> = config.resources.iter().map(|item| item.id.as_str()).collect();
    for item in &config.client_types {
        if !item.folder_suffix.trim().is_empty()
            && !item
                .folder_suffix
                .chars()
                .all(|character| character.is_ascii_alphanumeric())
        {
            return Err(format!(
                "Client type '{}' needs a folder suffix of letters or numbers",
                item.name
            ));
        }
        let mut choice_ids = HashSet::new();
        for choice in &item.choices {
            if choice.id.trim().is_empty() || !choice_ids.insert(choice.id.to_ascii_lowercase()) {
                return Err(format!(
                    "Client type '{}' has a missing or duplicate choice id",
                    item.name
                ));
            }
            if choice.options.is_empty() {
                return Err(format!(
                    "Choice '{}' on '{}' needs at least one option",
                    choice.name, item.name
                ));
            }
            let mut option_ids = HashSet::new();
            for option in &choice.options {
                if option.id.trim().is_empty() || !option_ids.insert(option.id.to_ascii_lowercase()) {
                    return Err(format!(
                        "Choice '{}' on '{}' has a missing or duplicate option id",
                        choice.name, item.name
                    ));
                }
            }
        }
        for (output_id, output) in &item.outputs {
            if !OUTPUT_IDS.contains(&output_id.as_str()) {
                return Err(format!(
                    "Client type '{}' includes an unknown output '{}'",
                    item.name, output_id
                ));
            }
            if let Some(choice_id) = output.choice_id.as_deref() {
                if !choice_id.is_empty()
                    && !item
                        .choices
                        .iter()
                        .any(|choice| choice.id.eq_ignore_ascii_case(choice_id))
                {
                    return Err(format!(
                        "Output '{}' on '{}' refers to an unknown choice",
                        output_id, item.name
                    ));
                }
            }
            if let Some(applies) = &output.applies_to {
                let Some(choice) = item
                    .choices
                    .iter()
                    .find(|choice| choice.id.eq_ignore_ascii_case(&applies.choice_id))
                else {
                    return Err(format!(
                        "Output '{}' on '{}' applies to an unknown choice",
                        output_id, item.name
                    ));
                };
                for option_id in &applies.option_ids {
                    if !choice
                        .options
                        .iter()
                        .any(|option| option.id.eq_ignore_ascii_case(option_id))
                    {
                        return Err(format!(
                            "Output '{}' on '{}' applies to an unknown choice option",
                            output_id, item.name
                        ));
                    }
                }
            }
            for resource in output.template_by_choice.values() {
                if !resources.contains(resource.as_str()) {
                    return Err(format!(
                        "Output '{}' on '{}' refers to an unknown template resource",
                        output_id, item.name
                    ));
                }
            }
            if let Some(layout) = output.layout.as_deref() {
                if !layout.is_empty() && !matches!(layout, "interview" | "standard") {
                    return Err(format!(
                        "Thumbnail layout on '{}' must be interview or standard",
                        item.name
                    ));
                }
            }
        }
    }
    for profile in &config.profiles {
        for output_id in profile.output_overrides.keys() {
            if !OUTPUT_IDS.contains(&output_id.as_str()) {
                return Err(format!(
                    "Project rule '{}' includes an unknown output switch '{}'",
                    profile.name, output_id
                ));
            }
        }
    }
    Ok(())
}

fn normalize_type(item: &mut WorkspaceClientType) {
    if item.folder_suffix.trim().is_empty() {
        item.folder_suffix = item.id.to_ascii_uppercase();
    } else {
        item.folder_suffix = item.folder_suffix.trim().to_ascii_uppercase();
    }
    derive_features(item);
}

fn derive_features(item: &mut WorkspaceClientType) {
    if item.outputs.is_empty() {
        return;
    }
    let mut features = Vec::new();
    if type_has_output_map(item, "premiere") {
        features.push("premiere_project".into());
    }
    if type_has_output_map(item, "seasons") {
        features.push("seasons".into());
    }
    if type_has_output_map(item, "social") {
        features.push("social_project".into());
    }
    if type_has_output_map(item, "reporting") {
        features.push("reporting".into());
    }
    item.features = features;
    let mut options = BTreeMap::new();
    if type_has_output_map(item, "premiere") {
        if let Some(output) = item.outputs.get("premiere") {
            if output.template_by_choice.len() > 1
                || item
                    .feature_options
                    .get("premiere_project")
                    .is_some_and(|values| values.len() > 1)
            {
                options.insert(
                    "premiere_project".into(),
                    vec!["standard".into(), "video_call".into()],
                );
            }
        }
    }
    if type_has_output_map(item, "seasons") {
        options.insert("seasons".into(), vec!["enabled".into()]);
    }
    item.feature_options = options;
}

fn type_has_output_map(item: &WorkspaceClientType, id: &str) -> bool {
    item.outputs.get(id).is_some_and(|output| output.enabled)
}

fn infer_choices(item: &WorkspaceClientType) -> Vec<WorkspaceChoice> {
    if item.id.eq_ignore_ascii_case("huddle")
        || item
            .feature_options
            .get("premiere_project")
            .is_some_and(|values| values.len() > 1)
    {
        return vec![WorkspaceChoice {
            id: "interview".into(),
            name: "Interview type".into(),
            options: vec![
                super::WorkspaceChoiceOption {
                    id: "physical".into(),
                    name: "In person".into(),
                    stored_value: Some("PHYSICAL".into()),
                },
                super::WorkspaceChoiceOption {
                    id: "video_call".into(),
                    name: "Video call".into(),
                    stored_value: Some("VIDEO_CALL".into()),
                },
            ],
        }];
    }
    Vec::new()
}

fn infer_outputs(item: &WorkspaceClientType) -> BTreeMap<String, WorkspaceOutput> {
    let mut outputs = BTreeMap::new();
    let id = item.id.to_ascii_lowercase();
    let premiere = item.features.iter().any(|feature| feature == "premiere_project")
        || matches!(id.as_str(), "exhibitor" | "huddle" | "product" | "mariyameets");
    if premiere {
        let mut output = WorkspaceOutput {
            enabled: true,
            ..WorkspaceOutput::default()
        };
        if id == "huddle"
            || item
                .feature_options
                .get("premiere_project")
                .is_some_and(|values| values.len() > 1)
        {
            output.template_by_choice = BTreeMap::from([
                ("physical".into(), "premiere_standard".into()),
                ("video_call".into(), "premiere_video_call".into()),
            ]);
        }
        outputs.insert("premiere".into(), output);
    }
    if item.features.iter().any(|feature| feature == "seasons") || id == "mariyameets" {
        outputs.insert(
            "seasons".into(),
            WorkspaceOutput {
                enabled: true,
                ..WorkspaceOutput::default()
            },
        );
    }
    if id == "huddle" {
        outputs.insert("booking".into(), enabled_output());
        outputs.insert(
            "interview_choice".into(),
            WorkspaceOutput {
                enabled: true,
                choice_id: Some("interview".into()),
                ..WorkspaceOutput::default()
            },
        );
        outputs.insert(
            "studio_session".into(),
            WorkspaceOutput {
                enabled: true,
                applies_to: Some(super::WorkspaceAppliesTo {
                    choice_id: "interview".into(),
                    option_ids: vec!["video_call".into()],
                }),
                ..WorkspaceOutput::default()
            },
        );
    }
    if matches!(id.as_str(), "huddle" | "exhibitor" | "product") {
        outputs.insert("approval".into(), enabled_output());
        outputs.insert(
            "thumbnail".into(),
            WorkspaceOutput {
                enabled: true,
                layout: Some(if id == "huddle" {
                    "interview".into()
                } else {
                    "standard".into()
                }),
                ..WorkspaceOutput::default()
            },
        );
        outputs.insert(
            "delivery_copy".into(),
            WorkspaceOutput {
                enabled: true,
                prompt_id: Some(id.clone()),
                ..WorkspaceOutput::default()
            },
        );
    }
    if id != "report" {
        outputs.insert("clips".into(), enabled_output());
    }
    outputs.insert("final".into(), enabled_output());
    if item.features.iter().any(|feature| feature == "social_project") || id == "social" {
        outputs.insert("social".into(), enabled_output());
    }
    if item.features.iter().any(|feature| feature == "reporting") || id == "report" {
        outputs.insert("reporting".into(), enabled_output());
    }
    outputs
}

fn enabled_output() -> WorkspaceOutput {
    WorkspaceOutput {
        enabled: true,
        ..WorkspaceOutput::default()
    }
}

