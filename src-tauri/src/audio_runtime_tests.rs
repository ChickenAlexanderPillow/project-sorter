use super::*;

#[test]
fn huddle_audio_share_keeps_the_original_windows_messages() {
    let share = Path::new(crate::site_defaults::HUDDLE_AUDIO_PACKAGE_SHARE);
    assert_eq!(
        missing_package_message(share),
        format!(
            "Audio package {VERSION} is missing from the NAS. Retry after it has been published."
        )
    );
    assert_eq!(
        unavailable_package_message(share),
        "Audio package unavailable. Connect to NASPLUS\\Vault and try again."
    );
}

#[test]
fn overridden_audio_share_is_named_in_setup_errors() {
    let share = Path::new(r"\\OTHERNAS\Vault\audio");
    assert!(missing_package_message(share).contains(r"\\OTHERNAS\Vault\audio"));
    assert!(unavailable_package_message(share).contains(r"\\OTHERNAS\Vault\audio"));
}

#[test]
fn partial_package_repairs_corrupt_and_missing_files_without_fetching_matches() {
    let temp = tempfile::tempdir().unwrap();
    let local = temp.path().join("local");
    let source = temp.path().join("source");
    let target = temp.path().join("target");
    for path in [&local, &source] {
        fs::create_dir(path).unwrap();
    }
    fs::write(local.join("same"), b"good").unwrap();
    fs::write(local.join("bad"), b"oops").unwrap();
    fs::write(local.join("obsolete"), b"old").unwrap();
    fs::write(source.join("bad"), b"good").unwrap();
    fs::write(source.join("new"), b"good").unwrap();
    let digest = hash(&local.join("same")).unwrap();
    let files = ["bad", "new", "same"]
        .into_iter()
        .map(|k| (k.to_owned(), digest.clone()))
        .collect();
    let result = populate(&source, Some(&local), &target, &files, |_| {}).unwrap();
    assert_eq!((result.reused, result.fetched, result.bytes), (1, 2, 8));
    assert!(!target.join("obsolete").exists());
    for name in files.keys() {
        assert_eq!(hash(&target.join(name)).unwrap(), digest);
    }
    fs::write(target.join("same"), b"repair").unwrap();
    assert_eq!(fs::read(local.join("same")).unwrap(), b"good");
}

fn no_network() -> Result<PathBuf> {
    panic!("unexpected package request")
}

#[test]
fn no_automatic_setup_for_new_or_disabled_pcs() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    let fresh = manage_at(dir, "update", no_network, |_| {}).unwrap();
    assert_eq!(fresh["updateAvailable"], false);
    assert!(!dir.join(COMPONENT).exists());
    let cfg = json!({"active":uuid::Uuid::new_v4().to_string(),"disabled":true});
    save(dir, &cfg).unwrap();
    let info = manage_at(dir, "update", no_network, |_| {}).unwrap();
    assert_eq!(info["disabled"], true);
    assert_eq!(info["updateAvailable"], true);
    assert_eq!(config(dir).unwrap(), cfg);
}

#[test]
fn unavailable_or_untrusted_update_preserves_state() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    let cfg = json!({"active":uuid::Uuid::new_v4().to_string()});
    save(dir, &cfg).unwrap();
    assert!(manage_at(dir, "update", || Err("offline".into()), |_| {}).is_err());
    fs::write(dir.join("runtime.json"), b"{}").unwrap();
    assert!(manage_at(dir, "update", || Ok(dir.to_owned()), |_| {}).is_err());
    assert_eq!(config(dir).unwrap(), cfg);
}

#[test]
#[ignore = "requires a local prior runtime and the new pinned package"]
fn real_incremental_upgrade() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    let old = PathBuf::from(std::env::var_os("PEPPER_TEST_OLD").unwrap());
    let new = PathBuf::from(std::env::var_os("PEPPER_TEST_NEW").unwrap());
    let id = json!(uuid::Uuid::new_v4().to_string());
    let local = slot(dir, &id).unwrap();
    let source = dir.join("delta");
    fs::create_dir(&source).unwrap();
    fs::create_dir(&local).unwrap();
    let files = manifest(&new).unwrap();
    for (name, digest) in &files {
        let src = old.join(name);
        if src.is_file() {
            let dst = local.join(name);
            fs::create_dir_all(dst.parent().unwrap()).unwrap();
            fs::copy(&src, dst).unwrap();
        }
        if hash(&src).as_ref() != Ok(digest) {
            let dst = source.join(name);
            fs::create_dir_all(dst.parent().unwrap()).unwrap();
            fs::copy(new.join(name), dst).unwrap();
        }
    }
    fs::copy(new.join("runtime.json"), source.join("runtime.json")).unwrap();
    fs::copy(old.join("runtime.json"), local.join("runtime.json")).unwrap();
    let cfg = json!({"active":id});
    save(dir, &cfg).unwrap();
    let result = manage_at(dir, "update", || Ok(source.clone()), |_| {}).unwrap();
    println!("{}", result["transfer"]);
    assert_eq!(result["installed"], true);
    assert_eq!(result["updateAvailable"], false);
    let next = config(dir).unwrap();
    assert_eq!(next["previous"], id);
    assert_ne!(next["active"], id);
    assert_eq!(
        manage_at(dir, "update", no_network, |_| {}).unwrap()["installed"],
        true
    );
    // A previously matching installation can be restored even offline.
    save(dir, &json!({"active":id,"previous":next["active"]})).unwrap();
    assert_eq!(
        manage_at(dir, "update", no_network, |_| {}).unwrap()["installed"],
        true
    );
    assert_eq!(config(dir).unwrap()["active"], next["active"]);
}

#[test]
fn bundled_runtime_search_includes_checkout_and_mac_resource_dirs() {
    let leaf = format!("resources/audio-runtime/{}", platform_id());
    let candidates = bundled_runtime_candidates();
    assert!(
        candidates
            .iter()
            .any(|path| path == &Path::new(env!("CARGO_MANIFEST_DIR")).join(&leaf)),
        "local checkout package must be searchable: {candidates:?}"
    );
    assert!(
        candidates.iter().any(|path| path.ends_with(&leaf)),
        "copied resource package must be searchable: {candidates:?}"
    );
    assert!(
        candidates.iter().any(|path| {
            path.ends_with(format!("Resources/resources/audio-runtime/{}", platform_id()))
                || path
                    .to_string_lossy()
                    .contains(&format!("Resources/resources/audio-runtime/{}", platform_id()))
        }),
        "macOS app Resources package must be searchable: {candidates:?}"
    );
}

#[test]
fn runtime_complete_requires_manifest_and_denoiser() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    assert!(!runtime_complete(root));
    fs::write(root.join("runtime.json"), b"{}").unwrap();
    assert!(!runtime_complete(root));
    fs::write(root.join("denoiser.onnx"), b"onnx").unwrap();
    assert!(runtime_complete(root));
}

#[test]
fn verify_walk_accepts_python_file_symlinks() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    fs::create_dir_all(root.join("python/bin")).unwrap();
    fs::write(root.join("python/bin/python3.12"), b"python").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink("python3.12", root.join("python/bin/python3")).unwrap();
    #[cfg(windows)]
    fs::write(root.join("python/bin/python3"), b"python").unwrap();
    let files = [
        "python/bin/python3.12".to_string(),
        "python/bin/python3".to_string(),
    ]
    .into_iter()
    .collect::<std::collections::BTreeSet<_>>();
    for entry in walkdir::WalkDir::new(root) {
        let entry = entry.unwrap();
        if entry.file_type().is_dir() {
            continue;
        }
        let name = entry
            .path()
            .strip_prefix(root)
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/");
        let regular =
            entry.file_type().is_file() || (entry.path().is_symlink() && entry.path().is_file());
        assert!(regular, "{name} should count as a runtime file");
        assert!(files.contains(&name), "unexpected {name}");
    }
}

#[cfg(debug_assertions)]
#[test]
fn dev_update_does_not_switch_installed_pepper() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    let installed = json!({"active":uuid::Uuid::new_v4().to_string()});
    let production = dir.join("component.json");
    fs::write(&production, installed.to_string()).unwrap();
    assert_eq!(config(dir).unwrap(), installed);
    let dev = json!({"active":uuid::Uuid::new_v4().to_string(),"previous":installed["active"]});
    save(dir, &dev).unwrap();
    assert_eq!(config(dir).unwrap(), dev);
    assert_eq!(fs::read_to_string(production).unwrap(), installed.to_string());
}
