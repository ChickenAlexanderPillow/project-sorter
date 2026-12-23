use sha2::{Digest, Sha256};
fn main() {
    println!("cargo:rerun-if-changed=resources/media-tools");
    let probe = "resources/media-tools/ffprobe.exe";
    println!("cargo:rerun-if-changed={probe}");
    println!("cargo:rerun-if-changed=icons/icon.ico");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        // The standalone WebView2 example needs the same common controls as Pepper.
        println!("cargo:rustc-link-arg-examples=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg-examples=/MANIFESTDEPENDENCY:type='win32' name='Microsoft.Windows.Common-Controls' version='6.0.0.0' processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'");
        let bytes = std::fs::read(probe).expect("Pepper requires its bundled FFprobe; restore resources/media-tools/ffprobe.exe");
        assert_eq!(format!("{:x}", Sha256::digest(bytes)), "05e8fa639450f8191635192871ae37a3ec3e4638fa12f3b7d49c6522ba16a8ed", "Bundled FFprobe checksum mismatch");
    }
    println!("cargo:rerun-if-changed=approval-manifest.json");
    tauri_build::build()
}
