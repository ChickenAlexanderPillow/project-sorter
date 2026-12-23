//! Local WebView2 fixture harness. No production plugins, stores or startup.
use std::path::Path;
use tauri::Manager;
#[path = "../src/thumbnail.rs"]
mod thumbnail;

fn main() {
    let mut context = tauri::generate_context!();
    let config = context.config_mut();
    config.identifier = "local.pepper.thumbnail-fixture".into();
    config.build.dev_url = Some("http://127.0.0.1:5221".parse().unwrap());
    config.app.windows[0].title = "Pepper thumbnail fixture".into();
    config.app.windows[0].decorations = true;
    config.app.windows[0].transparent = false;
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![thumbnail::thumbnail_editor])
        .run(context)
        .expect("fixture window");
}
