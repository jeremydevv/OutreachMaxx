use crate::{begin_close, finish_close, Desktop};
use rfd::FileDialog;
#[cfg(not(feature = "desktop-test"))]
use rfd::MessageDialog;
use serde_json::{json, Value};
use std::sync::atomic::Ordering;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem as Item, Submenu},
    AppHandle, Manager, Url, Wry,
};

fn external_url(value: &str) -> Option<Url> {
    if value.len() > 16_384 || value.contains(['\r', '\n', '\\']) {
        return None;
    }
    let url = Url::parse(value).ok()?;
    (url.scheme() == "https"
        && !url.cannot_be_a_base()
        && url.host_str().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none())
    .then_some(url)
}

// Only the service can issue host calls. The renderer has no file, shell or
// network plugin.
pub fn perform(_app: &AppHandle, value: &Value) -> Value {
    let unavailable = json!({"error": "Could not open the requested item."});
    match value["action"].as_str() {
        Some("external") => {
            let Some(url) = value["url"].as_str().and_then(external_url) else {
                return unavailable;
            };
            if open::that_detached(url.as_str()).is_ok() {
                return json!({});
            }
        }
        Some("documents") => {
            let dialog = match value["kind"].as_str() {
                Some("materials") => FileDialog::new()
                    .set_title("Choose résumés and outreach documents")
                    .add_filter("Résumé and documents", &["pdf", "docx", "txt", "md"]),
                Some("attachments") => {
                    FileDialog::new().set_title("Attach documents to this draft")
                }
                _ => return unavailable,
            };
            let paths = dialog.pick_files().unwrap_or_default();
            return json!({"filePaths": paths});
        }
        _ => {}
    }
    unavailable
}

#[cfg(not(feature = "desktop-test"))]
pub fn message(title: &str, details: &str) {
    MessageDialog::new()
        .set_title(title)
        .set_description(details)
        .show();
}

pub fn control(app: &AppHandle, name: &str, value: &Value) {
    let state = app.state::<Desktop>();
    let enabled = value["enabled"].as_bool().unwrap_or(false);
    match name {
        "settings" => {
            let enabled = enabled && !state.detached.load(Ordering::Acquire);
            state.settings_enabled.store(enabled, Ordering::Release);
            let _ = state.settings.set_enabled(enabled);
        }
        "after-save" => finish_close(app, enabled),
        _ => {}
    }
}

// Menu events and caption/keyboard actions use the same native window.
// The reference client's View menu changes the Chromium zoom level by half
// a step. Derive the scale from the level so repeated resets stay exact.
pub fn view_action(window: &tauri::WebviewWindow, name: &str) {
    let state = window.state::<Desktop>();
    if state.detached.load(Ordering::Acquire) {
        return;
    }
    match name {
        "minimize" => {
            let _ = window.minimize();
        }
        "maximize" if !window.is_fullscreen().unwrap_or(false) => {
            let _ = if window.is_maximized().unwrap_or(false) {
                window.unmaximize()
            } else {
                window.maximize()
            };
        }
        "fullscreen" => {
            if let Ok(full) = window.is_fullscreen() {
                let _ = window.set_fullscreen(!full);
            }
        }
        "zoom-in" | "zoom-out" | "actual-size" | "restore-zoom" => {
            let old = state.zoom.load(Ordering::Acquire);
            let step = match name {
                "zoom-in" => (old + 1).min(17),
                "zoom-out" => (old - 1).max(-15),
                "actual-size" => 0,
                _ => old,
            };
            let scale = 1.2_f64.powf(f64::from(step) / 2.);
            if window.set_zoom(scale).is_ok() {
                state.zoom.store(step, Ordering::Release);
                state.emit(json!({"event":"window:zoom", "args":[scale]}));
            }
        }
        _ => {}
    }
}

pub fn show_settings(app: &AppHandle) {
    let state = app.state::<Desktop>();
    if state.detached.load(Ordering::Acquire) || !state.settings_enabled.load(Ordering::Acquire) {
        return;
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
        state.emit(json!({"event":"spaces:open-settings","args":[]}));
    }
}

pub fn install_menu(app: &AppHandle) -> tauri::Result<MenuItem<Wry>> {
    let settings = MenuItem::with_id(app, "settings", "Settings…", false, Some("CmdOrCtrl+,"))?;
    let releases_item = MenuItem::with_id(
        app,
        "releases",
        "View releases on GitHub",
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "quit", "Quit OutreachMaxx", true, Some("CmdOrCtrl+Q"))?;
    let close = MenuItem::with_id(app, "close", "Close Window", true, Some("CmdOrCtrl+W"))?;
    let application = Submenu::with_items(
        app,
        if cfg!(target_os = "macos") {
            "OutreachMaxx"
        } else {
            "File"
        },
        true,
        &[
            &Item::about(app, None, None)?,
            &MenuItem::with_id(app, "updates", "Check for Updates…", true, None::<&str>)?,
            &Item::separator(app)?,
            &settings,
            &releases_item,
            &Item::separator(app)?,
            #[cfg(target_os = "macos")]
            &Item::services(app, None)?,
            #[cfg(target_os = "macos")]
            &Item::separator(app)?,
            #[cfg(target_os = "macos")]
            &Item::hide(app, None)?,
            #[cfg(target_os = "macos")]
            &Item::hide_others(app, None)?,
            #[cfg(target_os = "macos")]
            &Item::show_all(app, None)?,
            #[cfg(target_os = "macos")]
            &Item::separator(app)?,
            &quit,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &Item::undo(app, None)?,
            &Item::redo(app, None)?,
            &Item::separator(app)?,
            &Item::cut(app, None)?,
            &Item::copy(app, None)?,
            &Item::paste(app, None)?,
            #[cfg(target_os = "macos")]
            &Item::paste_and_match_style(app, None)?,
            &Item::delete(app, None)?,
            &Item::separator(app)?,
            &Item::select_all(app, None)?,
        ],
    )?;
    // Predefined fullscreen is macOS-only. GTK also omits the predefined
    // minimize and maximize items, leaving empty entries in the menu bar.
    #[cfg(target_os = "macos")]
    let fullscreen = Item::fullscreen(app, None)?;
    #[cfg(not(target_os = "macos"))]
    let fullscreen = MenuItem::with_id(app, "fullscreen", "Toggle Full Screen", true, Some("F11"))?;
    let view = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &MenuItem::with_id(app, "actual-size", "Actual Size", true, Some("CmdOrCtrl+0"))?,
            &MenuItem::with_id(app, "zoom-in", "Zoom In", true, Some("CmdOrCtrl+Equal"))?,
            &MenuItem::with_id(app, "zoom-out", "Zoom Out", true, Some("CmdOrCtrl+Minus"))?,
            &Item::separator(app)?,
            &fullscreen,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            #[cfg(target_os = "macos")]
            &Item::minimize(app, None)?,
            #[cfg(target_os = "macos")]
            &Item::maximize(app, None)?,
            #[cfg(not(target_os = "macos"))]
            &MenuItem::with_id(app, "minimize", "Minimize", true, Some("Ctrl+M"))?,
            #[cfg(not(target_os = "macos"))]
            &MenuItem::with_id(app, "maximize", "Zoom", true, None::<&str>)?,
            #[cfg(target_os = "macos")]
            &Item::separator(app)?,
            &close,
        ],
    )?;
    let menu = Menu::with_items(app, &[&application, &edit, &view, &window])?;
    app.set_menu(menu)?;
    app.on_menu_event(|app, event| match event.id().as_ref() {
        "settings" => show_settings(app),
        name
        @ ("minimize" | "maximize" | "fullscreen" | "actual-size" | "zoom-in" | "zoom-out") => {
            if let Some(window) = app.get_webview_window("main") {
                view_action(&window, name);
            }
        }
        "close" => begin_close(app, false),
        "quit" => begin_close(app, true),
        "updates" => crate::updates::check(app),
        "releases" => {
            let _ = open::that_detached("https://github.com/jeremydevv/OutreachMaxx/releases");
        }
        _ => {}
    });
    Ok(settings)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_launch_browser_destinations() {
        assert!(external_url("https://example.org/path#provider=gmail").is_some());
        for input in [
            "file:///tmp/secret",
            "javascript:alert(1)",
            "https://user@host/",
            "https://host:8000/",
            "http://localhost/",
            "https://host/\nx",
        ] {
            assert!(external_url(input).is_none());
        }
    }
}
