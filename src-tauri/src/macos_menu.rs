//! Native macOS menu bar. Windows keeps its custom caption buttons and has no app menu.
#![cfg(target_os = "macos")]

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem, Submenu},
    App, Emitter, Manager, Runtime,
};

pub fn install<R: Runtime>(app: &App<R>) -> tauri::Result<()> {
    let handle = app.handle();
    let about = PredefinedMenuItem::about(handle, Some("Pepper"), None)?;
    let settings = MenuItem::with_id(handle, "settings", "Settings…", true, Some("CmdOrCtrl+,"))?;
    let hide = PredefinedMenuItem::hide(handle, None)?;
    let hide_others = PredefinedMenuItem::hide_others(handle, None)?;
    let show_all = PredefinedMenuItem::show_all(handle, None)?;
    let quit = PredefinedMenuItem::quit(handle, None)?;
    let app_menu = Submenu::with_items(
        handle,
        "Pepper",
        true,
        &[
            &about,
            &PredefinedMenuItem::separator(handle)?,
            &settings,
            &PredefinedMenuItem::separator(handle)?,
            &hide,
            &hide_others,
            &show_all,
            &PredefinedMenuItem::separator(handle)?,
            &quit,
        ],
    )?;

    let edit = Submenu::with_items(
        handle,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(handle, None)?,
            &PredefinedMenuItem::redo(handle, None)?,
            &PredefinedMenuItem::separator(handle)?,
            &PredefinedMenuItem::cut(handle, None)?,
            &PredefinedMenuItem::copy(handle, None)?,
            &PredefinedMenuItem::paste(handle, None)?,
            &PredefinedMenuItem::select_all(handle, None)?,
        ],
    )?;

    let minimize = PredefinedMenuItem::minimize(handle, None)?;
    let zoom = PredefinedMenuItem::maximize(handle, None)?;
    let fullscreen = PredefinedMenuItem::fullscreen(handle, None)?;
    let close = PredefinedMenuItem::close_window(handle, None)?;
    let window = Submenu::with_items(
        handle,
        "Window",
        true,
        &[
            &minimize,
            &zoom,
            &fullscreen,
            &PredefinedMenuItem::separator(handle)?,
            &close,
        ],
    )?;

    let menu = Menu::with_items(handle, &[&app_menu, &edit, &window])?;
    app.set_menu(menu)?;
    app.on_menu_event(|app, event| {
        if event.id() == "settings" {
            let _ = app.emit("pepper-menu-settings", ());
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_focus();
            }
        }
    });
    Ok(())
}
