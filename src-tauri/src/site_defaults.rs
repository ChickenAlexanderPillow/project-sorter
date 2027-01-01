//! Workplace defaults for the current Huddle NAS layout.
//! Each value stays in force until an environment variable replaces it, so an
//! existing Windows install keeps the same paths.

use std::path::PathBuf;

pub const HUDDLE_WORKSPACE_ROOT: &str = r"Z:\The Huddle\Production";
pub const HUDDLE_TEMPLATE_STANDARD: &str = r"Z:\The Huddle\Templates\Copied_Huddle Master Template 2026_4K_2\Huddle Master Template 2026_4K_2.prproj";
pub const HUDDLE_TEMPLATE_VIDEO_CALL: &str = r"Z:\The Huddle\Templates\Copied_Huddle Master Template Scenes Switching 2026 4K_1\Huddle Master Template Scenes Switching 2026 4K_1.prproj";
pub const HUDDLE_AUDIO_PACKAGE_SHARE: &str = r"\\NASPLUS\Vault\.pepper-packages\audio";

fn configured(name: &str, preset: &str) -> String {
    std::env::var(name)
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| preset.to_string())
}

pub fn workspace_root() -> String {
    configured("PEPPER_WORKSPACE_ROOT", HUDDLE_WORKSPACE_ROOT)
}

pub fn template_standard() -> String {
    configured("PEPPER_TEMPLATE_STANDARD", HUDDLE_TEMPLATE_STANDARD)
}

pub fn template_video_call() -> String {
    configured("PEPPER_TEMPLATE_VIDEO_CALL", HUDDLE_TEMPLATE_VIDEO_CALL)
}

pub fn audio_package_share() -> PathBuf {
    PathBuf::from(configured(
        "PEPPER_AUDIO_PACKAGE_SHARE",
        HUDDLE_AUDIO_PACKAGE_SHARE,
    ))
}

#[cfg(test)]
pub(crate) static TEST_ENV_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[cfg(test)]
mod tests {
    use super::*;
    const KEYS: [&str; 4] = [
        "PEPPER_WORKSPACE_ROOT",
        "PEPPER_TEMPLATE_STANDARD",
        "PEPPER_TEMPLATE_VIDEO_CALL",
        "PEPPER_AUDIO_PACKAGE_SHARE",
    ];

    struct Restore(Vec<(&'static str, Option<String>)>);

    impl Drop for Restore {
        fn drop(&mut self) {
            for (key, value) in &self.0 {
                match value {
                    Some(value) => std::env::set_var(key, value),
                    None => std::env::remove_var(key),
                }
            }
        }
    }

    fn capture() -> Restore {
        Restore(
            KEYS.iter()
                .map(|key| (*key, std::env::var(key).ok()))
                .collect(),
        )
    }

    fn clear() {
        for key in KEYS {
            std::env::remove_var(key);
        }
    }

    #[test]
    fn huddle_preset_is_used_when_no_override_is_set() {
        let _lock = TEST_ENV_LOCK
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let _restore = capture();
        clear();
        assert_eq!(workspace_root(), HUDDLE_WORKSPACE_ROOT);
        assert_eq!(template_standard(), HUDDLE_TEMPLATE_STANDARD);
        assert_eq!(template_video_call(), HUDDLE_TEMPLATE_VIDEO_CALL);
        assert_eq!(
            audio_package_share(),
            PathBuf::from(HUDDLE_AUDIO_PACKAGE_SHARE)
        );
    }

    #[test]
    fn environment_overrides_replace_the_huddle_preset() {
        let _lock = TEST_ENV_LOCK
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let _restore = capture();
        std::env::set_var("PEPPER_WORKSPACE_ROOT", r"D:\Studio\Production");
        std::env::set_var(
            "PEPPER_TEMPLATE_STANDARD",
            r"D:\Studio\Templates\standard.prproj",
        );
        std::env::set_var(
            "PEPPER_TEMPLATE_VIDEO_CALL",
            r"D:\Studio\Templates\video-call.prproj",
        );
        std::env::set_var("PEPPER_AUDIO_PACKAGE_SHARE", r"\\OTHERNAS\Vault\audio");
        assert_eq!(workspace_root(), r"D:\Studio\Production");
        assert_eq!(template_standard(), r"D:\Studio\Templates\standard.prproj");
        assert_eq!(
            template_video_call(),
            r"D:\Studio\Templates\video-call.prproj"
        );
        assert_eq!(
            audio_package_share(),
            PathBuf::from(r"\\OTHERNAS\Vault\audio")
        );

        std::env::set_var("PEPPER_WORKSPACE_ROOT", "   ");
        std::env::set_var("PEPPER_TEMPLATE_STANDARD", "");
        std::env::set_var("PEPPER_TEMPLATE_VIDEO_CALL", "\t");
        std::env::set_var("PEPPER_AUDIO_PACKAGE_SHARE", " ");
        assert_eq!(workspace_root(), HUDDLE_WORKSPACE_ROOT);
        assert_eq!(template_standard(), HUDDLE_TEMPLATE_STANDARD);
        assert_eq!(template_video_call(), HUDDLE_TEMPLATE_VIDEO_CALL);
        assert_eq!(
            audio_package_share(),
            PathBuf::from(HUDDLE_AUDIO_PACKAGE_SHARE)
        );
    }
}
