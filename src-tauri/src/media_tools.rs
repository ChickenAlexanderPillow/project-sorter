//! Platform-specific bundled media tools. Windows keeps ffprobe.exe and its checksum.
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
};

pub const WINDOWS_PROBE_SHA256: &str =
    "05e8fa639450f8191635192871ae37a3ec3e4638fa12f3b7d49c6522ba16a8ed";
pub const DARWIN_X64_PROBE_SHA256: &str =
    "f7928a29c68c15cad6ef95b759d40477e3c97a3e74ff8ca69412d09f5889e9f6";
pub const DARWIN_ARM64_PROBE_SHA256: &str =
    "bb2db6f5d8cef919da12fbf592119a987202a8c060a886f3cab091f9cab90b64";
pub const DARWIN_X64_FFMPEG_SHA256: &str =
    "23fb76dd559e155e49b9808b86ab5117f297b76294a798e4ef6cbb12fd15a689";
pub const DARWIN_ARM64_FFMPEG_SHA256: &str =
    "a90e3db6a3fd35f6074b013f948b1aa45b31c6375489d39e572bea3f18336584";

pub fn probe_file_name() -> &'static str {
    if cfg!(windows) {
        "ffprobe.exe"
    } else if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        "ffprobe-darwin-arm64"
    } else if cfg!(target_os = "macos") {
        "ffprobe-darwin-x64"
    } else {
        "ffprobe"
    }
}

pub fn ffmpeg_file_name() -> &'static str {
    if cfg!(windows) {
        "ffmpeg.exe"
    } else if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        "ffmpeg-darwin-arm64"
    } else if cfg!(target_os = "macos") {
        "ffmpeg-darwin-x64"
    } else {
        "ffmpeg"
    }
}

pub fn node_file_name() -> &'static str {
    if cfg!(windows) {
        "node.exe"
    } else {
        "node"
    }
}

fn digest(path: &Path) -> Result<String, String> {
    let bytes = fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(format!("{:x}", Sha256::digest(bytes)))
}

fn verify(path: &Path, expected: &str) -> Result<PathBuf, String> {
    if digest(path)? != expected {
        return Err(format!(
            "Bundled media tool checksum mismatch: {}",
            path.display()
        ));
    }
    Ok(path.to_path_buf())
}

fn installed_dir(leaf: &str) -> Result<PathBuf, String> {
    Ok(std::env::current_exe()
        .map_err(|e| e.to_string())?
        .parent()
        .ok_or("Application directory unavailable")?
        .join(leaf))
}

fn debug_dir(leaf: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join(leaf)
}

fn first_existing(candidates: impl IntoIterator<Item = PathBuf>) -> Option<PathBuf> {
    candidates.into_iter().find(|path| path.is_file())
}

fn which(name: &str) -> Option<PathBuf> {
    std::env::var_os("PATH").and_then(|paths| {
        std::env::split_paths(&paths)
            .map(|dir| dir.join(name))
            .find(|path| path.is_file())
    })
}

pub fn bundled_ffprobe() -> Result<PathBuf, String> {
    if cfg!(all(windows, target_arch = "x86_64")) {
        let mut installed = installed_dir("resources/media-tools")?.join("ffprobe.exe");
        if cfg!(debug_assertions) && !installed.is_file() {
            installed = debug_dir("resources/media-tools").join("ffprobe.exe");
        }
        return verify(&installed, WINDOWS_PROBE_SHA256)
            .map_err(|e| format!("Bundled FFprobe unavailable: {e}"));
    }
    if cfg!(target_os = "macos") {
        let name = probe_file_name();
        let expected = if cfg!(target_arch = "aarch64") {
            DARWIN_ARM64_PROBE_SHA256
        } else {
            DARWIN_X64_PROBE_SHA256
        };
        return macos_tool(name, expected);
    }
    Err("Bundled FFprobe is unavailable on this platform".into())
}

pub fn bundled_ffmpeg() -> Result<PathBuf, String> {
    if cfg!(windows) {
        return Err("Windows FFmpeg is resolved from the audio runtime package.".into());
    }
    if cfg!(target_os = "macos") {
        let name = ffmpeg_file_name();
        let expected = if cfg!(target_arch = "aarch64") {
            DARWIN_ARM64_FFMPEG_SHA256
        } else {
            DARWIN_X64_FFMPEG_SHA256
        };
        return macos_tool(name, expected);
    }
    first_existing([
        debug_dir("resources/darwin-media-tools").join(ffmpeg_file_name()),
        debug_dir("resources/media-tools").join(ffmpeg_file_name()),
    ])
    .or_else(|| which(ffmpeg_file_name()))
    .ok_or_else(|| "FFmpeg is unavailable on this platform".into())
}

fn macos_tool(name: &str, expected: &str) -> Result<PathBuf, String> {
    let mut candidates = Vec::new();
    if let Ok(dir) = installed_dir("resources/darwin-media-tools") {
        candidates.push(dir.join(name));
    }
    if cfg!(debug_assertions) {
        candidates.push(debug_dir("resources/darwin-media-tools").join(name));
    }
    let found = first_existing(candidates).ok_or_else(|| {
        format!("Bundled {name} is missing. Run scripts/fetch-macos-media-tools.sh before packaging.")
    })?;
    verify(&found, expected)
}

pub fn bundled_node(approvals_dir: &Path) -> Option<PathBuf> {
    let bundled = approvals_dir.join(node_file_name());
    bundled.is_file().then_some(bundled)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_tool_names_stay_exe() {
        if cfg!(windows) {
            assert_eq!(probe_file_name(), "ffprobe.exe");
            assert_eq!(ffmpeg_file_name(), "ffmpeg.exe");
            assert_eq!(node_file_name(), "node.exe");
        } else {
            assert!(!probe_file_name().ends_with(".exe"));
            assert_ne!(node_file_name(), "node.exe");
        }
    }
}
