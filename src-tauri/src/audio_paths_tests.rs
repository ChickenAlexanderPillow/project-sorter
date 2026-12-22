use super::*;
use std::path::Path;

// Windows runners can expose TEMP through a short name or junction.
// Use direct paths so route checks exercise the client layout itself.
fn direct_tempdir() -> tempfile::TempDir {
    tempfile::tempdir_in(canonical(&std::env::temp_dir()).unwrap()).unwrap()
}

fn make(root: &Path, meta: Value) -> PathBuf {
    let client = root.join("Client");
    for dir in [
        "Sound/Mics",
        "Sound/Done",
        "Sound/Music",
        "Other/Done",
        "01_MEDIA/040_AUDIO_RAW",
        "01_MEDIA/030_AUDIO_CLEAN",
    ] {
        fs::create_dir_all(client.join(dir)).unwrap();
    }
    fs::write(client.join(".pepper-client.json"), meta.to_string()).unwrap();
    client
}
fn custom(root: &Path) -> PathBuf {
    make(
        root,
        json!({"folder_destinations":{"audio_raw":"Sound/Mics","audio_clean":"Sound/Done","music":"Sound/Music"}}),
    )
}
#[test]
fn routes_and_membership() {
    let tmp = direct_tempdir();
    let root = tmp.path();
    let client = custom(root);
    let dirs = Routes::resolve(root, &client).unwrap();
    let path = dirs.raw.join("host.wav");
    fs::write(&path, b"raw").unwrap();
    dirs.probe().unwrap();
    let req=dirs.request(&json!({"tracks":[{"path":path,"kind":"clean","role":"Host"}],"action":"sync","root":"foreign","clean_dir":"foreign","profile":"dialogue_v2"})).unwrap();
    assert_eq!(req["tracks"][0]["kind"], "raw");
    assert_eq!(req["clean_dir"], "Done");
    assert!(req.get("profile").is_none());
    for sub in [
        "Sound/Music/host.wav",
        "Sound/Done/.stage-a/x.wav",
        "Sound/Mics/_ARCHIVE/host.wav",
        "Sound/Mics/.copy.wav",
        "Sound/Mics/host.partial.wav",
        "Sound/Done/nested/file.wav",
    ] {
        let other = client.join(sub);
        fs::create_dir_all(other.parent().unwrap()).unwrap();
        fs::write(&other, b"audio").unwrap();
        assert!(dirs.source(&other).is_err(), "{sub}");
    }
    let outside = direct_tempdir();
    let other = custom(outside.path());
    assert!(Routes::resolve(root, &other).is_err());
    assert!(dirs.source(&other.join("Sound/Mics/host.wav")).is_err());
    fs::rename(&dirs.clean, client.join("offline")).unwrap();
    assert!(dirs.probe().is_err());
    assert!(Routes::resolve(root, &client).is_err());
    assert_eq!(fs::read(&path).unwrap(), b"raw");
}
#[test]
fn unsupported_layouts_never_fall_back() {
    let tmp = direct_tempdir();
    let root = tmp.path();
    for clean in ["", "Other/Done", "Sound/Mics", "../Other", "Sound/.pepper"] {
        let client = make(
            root,
            json!({"folder_destinations":{"audio_raw":"Sound/Mics","audio_clean":clean}}),
        );
        assert!(Routes::resolve(root, &client).is_err(), "{clean}");
    }
    let client = make(
        root,
        json!({"folder_destinations":{"audio_raw":"Sound/Mics"}}),
    );
    assert!(Routes::resolve(root, &client).is_err());
    let client = make(root, json!({}));
    assert!(Routes::resolve(root, &client)
        .unwrap()
        .raw
        .ends_with("040_AUDIO_RAW"));
}
#[test]
fn unfinished_or_music_is_not_a_microphone() {
    let tmp = direct_tempdir();
    let root = tmp.path();
    let client = custom(root);
    let routes = Routes::resolve(root, &client).unwrap();
    let source = routes.raw.join("test.wav");
    fs::write(&source, b"abc").unwrap();
    let state = root.join("_INGEST/state");
    fs::create_dir_all(&state).unwrap();
    for (role, status, ok) in [
        ("Music", "Filed", false),
        ("Raw audio", "Verified", false),
        ("Raw audio", "Filed", true),
    ] {
        let row = json!({"id":"1","source":"test","name":"test.wav","relative_path":"test.wav","inbox_path":"test","size":3,"sha256":crate::audio_runtime::hash(&source).unwrap(),"role":role,"status":status,"destinations":[source]});
        fs::write(
            state.join("manifest.json"),
            json!({"schema_version":1,"files":[row]}).to_string(),
        )
        .unwrap();
        assert_eq!(routes.completed(&source, "raw").is_ok(), ok);
    }
}

#[test]
fn shared_paths_preserve_ui_identity_and_project_boundaries() {
    let paths = ProjectPaths {
        display: PathBuf::from(r"Z:\Shows\North"),
        shared: PathBuf::from(r"\\NASPLUS\Vault\Shows\North"),
    };
    assert_eq!(drive_kind(&paths.shared), 4);
    let mut event = json!({
        "jobs":[{"plan":{"tracks":[{"source":{"path":paths.shared.join("Mic.wav")}}]}}],
        "file":paths.shared.join("Mic.wav"),
        "other":r"\\NASPLUS\Vault\Shows\Northwest\Mic.wav",
        "confirmation":"abc"
    });
    paths.display_paths(&mut event);
    assert_eq!(event["file"], r"Z:\Shows\North\Mic.wav");
    assert_eq!(
        event["jobs"][0]["plan"]["tracks"][0]["source"]["path"],
        event["file"]
    );
    assert_eq!(event["other"], r"\\NASPLUS\Vault\Shows\Northwest\Mic.wav");
    assert_eq!(event["confirmation"], "abc");
}

#[test]
#[ignore = "Set PEPPER_AUDIO_TEST_SHARE to a writable mapped NAS QA folder"]
fn mapped_nas_and_unc_publish_to_one_client() {
    let staging = std::env::var_os("PEPPER_AUDIO_TEST_SHARE").unwrap();
    let tmp = tempfile::tempdir_in(staging).unwrap();
    let root = tmp.path();
    let client = custom(root);
    let raw = client.join(r"Sound\Mics\Host.wav");
    fs::write(&raw, b"untouched").unwrap();
    let routes = Routes::resolve(root, &client).unwrap();
    assert!(routes.paths.shared.to_string_lossy().starts_with(r"\\"));
    let other = Routes::resolve(&routes.paths.shared, &routes.client).unwrap();
    assert_eq!(other.clean, routes.clean);
    routes.probe().unwrap();
    let draft = json!({"tracks":[{"path":raw}],"action":"clean","profile":"dialogue_v2"});
    assert_eq!(
        routes.request(&draft).unwrap()["tracks"][0]["path"],
        json!(other.raw.join("Host.wav"))
    );
    assert_eq!(fs::read(raw).unwrap(), b"untouched");
}
