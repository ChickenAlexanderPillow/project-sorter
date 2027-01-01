use sha2::{Digest, Sha256};
fn main() {
    println!("cargo:rerun-if-changed=resources/media-tools");
    let probe = "resources/media-tools/ffprobe.exe";
    println!("cargo:rerun-if-changed={probe}");
    println!("cargo:rerun-if-changed=resources/darwin-media-tools");
    println!("cargo:rerun-if-changed=icons/icon.ico");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        // The standalone WebView2 example needs the same common controls as Pepper.
        println!("cargo:rustc-link-arg-examples=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg-examples=/MANIFESTDEPENDENCY:type='win32' name='Microsoft.Windows.Common-Controls' version='6.0.0.0' processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'");
        let bytes = std::fs::read(probe).expect("Pepper requires its bundled FFprobe; restore resources/media-tools/ffprobe.exe");
        assert_eq!(format!("{:x}", Sha256::digest(bytes)), "05e8fa639450f8191635192871ae37a3ec3e4638fa12f3b7d49c6522ba16a8ed", "Bundled FFprobe checksum mismatch");
    }
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let (probe_name, probe_sha, ffmpeg_name, ffmpeg_sha) =
            if std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() == Ok("aarch64") {
                (
                    "resources/darwin-media-tools/ffprobe-darwin-arm64",
                    "bb2db6f5d8cef919da12fbf592119a987202a8c060a886f3cab091f9cab90b64",
                    "resources/darwin-media-tools/ffmpeg-darwin-arm64",
                    "a90e3db6a3fd35f6074b013f948b1aa45b31c6375489d39e572bea3f18336584",
                )
            } else {
                (
                    "resources/darwin-media-tools/ffprobe-darwin-x64",
                    "f7928a29c68c15cad6ef95b759d40477e3c97a3e74ff8ca69412d09f5889e9f6",
                    "resources/darwin-media-tools/ffmpeg-darwin-x64",
                    "23fb76dd559e155e49b9808b86ab5117f297b76294a798e4ef6cbb12fd15a689",
                )
            };
        for (path, expected) in [(probe_name, probe_sha), (ffmpeg_name, ffmpeg_sha)] {
            println!("cargo:rerun-if-changed={path}");
            let bytes = std::fs::read(path).unwrap_or_else(|_| {
                panic!("Pepper requires bundled macOS media tools; run scripts/fetch-macos-media-tools.sh to restore {path}")
            });
            assert_eq!(
                format!("{:x}", Sha256::digest(bytes)),
                expected,
                "Bundled macOS media tool checksum mismatch for {path}"
            );
        }
    }
    let audio_pin = if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        Some((
            "resources/audio-runtime/windows-x64/runtime.json",
            "audio-runtime-windows-x64.sha256",
        ))
    } else if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        if std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() == Ok("aarch64") {
            Some((
                "resources/audio-runtime/macos-arm64/runtime.json",
                "audio-runtime-macos-arm64.sha256",
            ))
        } else {
            Some((
                "resources/audio-runtime/macos-x64/runtime.json",
                "audio-runtime-macos-x64.sha256",
            ))
        }
    } else {
        None
    };
    if let Some((runtime, pin_file)) = audio_pin {
        println!("cargo:rerun-if-changed=resources/audio-runtime");
        println!("cargo:rerun-if-changed={runtime}");
        println!("cargo:rerun-if-changed={pin_file}");
        let expected = std::fs::read_to_string(pin_file)
            .unwrap_or_else(|_| panic!("Missing audio runtime pin {pin_file}"));
        let bytes = std::fs::read(runtime).unwrap_or_else(|_| {
            panic!("Pepper requires the bundled audio runtime; run python3 scripts/fetch-audio-runtime.py to restore {runtime}")
        });
        assert_eq!(
            format!("{:x}", Sha256::digest(bytes)),
            expected.trim(),
            "Bundled audio runtime checksum mismatch"
        );
    }
    println!("cargo:rerun-if-changed=approval-manifest.json");
    tauri_build::build()
}
