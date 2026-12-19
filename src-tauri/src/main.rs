#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(feature = "desktop-test")]
#[path = "../../tests/desktop/harness.rs"]
mod harness;
mod native;
mod profile;
mod service;
mod updates;
#[cfg(windows)]
mod worker_job;

use serde_json::{json, Value};
use service::{Paths, Service};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{
    ipc::{Channel, Response},
    menu::MenuItem,
    webview::NewWindowResponse,
    AppHandle, Manager, RunEvent, State, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    WindowEvent, Wry,
};

struct Desktop {
    paths: Paths,
    _lease: profile::Lease,
    service: Mutex<Option<Arc<Service>>>,
    events: Mutex<Option<Channel<Value>>>,
    update: updates::State,
    settings: MenuItem<Wry>,
    settings_enabled: AtomicBool,
    zoom: std::sync::atomic::AtomicI8,
    closing: Mutex<Option<(Instant, bool)>>,
    exiting: AtomicBool,
    detached: Arc<AtomicBool>,
    local: bool,
}

impl Desktop {
    fn service(&self, app: &AppHandle) -> Result<Arc<Service>, String> {
        let mut slot = self.service.lock().unwrap();
        if let Some(s) = slot.as_ref().filter(|s| !s.dead.load(Ordering::Acquire)) {
            return Ok(s.clone());
        }
        // A failed call is never replayed, especially a send. A later, explicit
        // request can start a fresh worker and use normal journal recovery.
        let service = Service::start(app, &self.paths)?;
        *slot = Some(service.clone());
        Ok(service)
    }

    fn emit(&self, message: Value) -> bool {
        self.events
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|events| events.send(message).is_ok())
    }
}

fn allowed(url: &Url) -> bool {
    let local = if cfg!(windows) {
        url.scheme() == "http" && url.host_str() == Some("tauri.localhost")
    } else {
        url.scheme() == "tauri" && url.host_str() == Some("localhost")
    };
    local
        && matches!(url.path(), "/" | "/index.html")
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
}

// A closed Mac window can navigate only to the empty document. No
// application command accepts that document as an origin.
fn navigation_allowed(url: &Url, detached: bool) -> bool {
    if detached {
        return cfg!(target_os = "macos") && url.as_str() == "about:blank";
    }
    allowed(url)
}

fn authorize(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main"
        && !window.state::<Desktop>().detached.load(Ordering::Acquire)
        && window.url().is_ok_and(|u| allowed(&u))
    {
        return Ok(());
    }
    Err("Unavailable".to_owned())
}

#[tauri::command]
async fn attach(
    window: WebviewWindow,
    state: State<'_, Desktop>,
    events: Channel<Value>,
) -> Result<bool, String> {
    authorize(&window)?;
    *state.events.lock().unwrap() = Some(events);
    state.service(window.app_handle())?.ready().await?;
    if state.zoom.load(Ordering::Acquire) != 0 {
        native::view_action(&window, "restore-zoom");
    }
    Ok(window.is_fullscreen().unwrap_or(false))
}

#[tauri::command]
async fn request(
    window: WebviewWindow,
    state: State<'_, Desktop>,
    method: String,
    payload: String,
) -> Result<Response, String> {
    authorize(&window)?;
    state
        .service(window.app_handle())?
        .request(&method, &payload)
        .await
}

// Large snapshots already contain JSON. A byte buffer avoids quoting it
// again as part of the IPC envelope. Only these two same-origin operations
// accept binary input. They still use the regular framing and size checks.
#[tauri::command]
async fn data_request(
    window: WebviewWindow,
    state: State<'_, Desktop>,
    request: tauri::ipc::Request<'_>,
) -> Result<Response, String> {
    authorize(&window)?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Binary transfer unavailable.".into());
    };
    let method = match request
        .headers()
        .get("x-outreach-data")
        .and_then(|h| h.to_str().ok())
    {
        Some("save") => "spaces:save",
        Some("file") => "spaces:file",
        _ => return Err("Unavailable".into()),
    };
    let payload = std::str::from_utf8(bytes).map_err(|_| "Invalid desktop data.")?;
    state
        .service(window.app_handle())?
        .request(method, payload)
        .await
}

fn begin_close(app: &AppHandle, quit: bool) {
    let state = app.state::<Desktop>();
    if state.exiting.load(Ordering::Acquire) || (!quit && state.detached.load(Ordering::Acquire)) {
        return;
    }
    {
        let mut pending = state.closing.lock().unwrap();
        if let Some((at, quitting)) = pending.as_mut() {
            *quitting |= quit;
            if at.elapsed() < Duration::from_secs(10) {
                return;
            }
            // A second click after a stuck renderer must retain a prior Quit.
            *at = Instant::now();
        } else {
            *pending = Some((Instant::now(), quit || !cfg!(target_os = "macos")));
        }
    }
    if !state.emit(json!({"event":"window:closing", "args":[]})) {
        finish_close(app, true);
    }
}

fn finish_close(app: &AppHandle, ready: bool) {
    let state = app.state::<Desktop>();
    let Some((_, quit)) = state.closing.lock().unwrap().take() else {
        return;
    };
    let update = state.update.pending.lock().unwrap().take();
    if !ready {
        if update.is_some() {
            state.update.busy.store(false, Ordering::Release);
        }
        return;
    }
    if let Some((package, bytes)) = update {
        state.exiting.store(true, Ordering::Release);
        if package.install(bytes).is_err() {
            state.exiting.store(false, Ordering::Release);
            state.update.busy.store(false, Ordering::Release);
            updates::notice(
                "Could not install the update. Check installation permissions and try again.",
            );
            return;
        }
        if let Some(worker) = state.service.lock().unwrap().take() {
            worker.stop();
        }
        app.request_restart();
        return;
    }
    if quit {
        state.exiting.store(true, Ordering::Release);
        app.exit(0);
    }
    #[cfg(target_os = "macos")]
    if !quit {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || close_mac_view(&handle));
    }
}

#[cfg(target_os = "macos")]
fn close_mac_view(app: &AppHandle) {
    let state = app.state::<Desktop>();
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if state.exiting.load(Ordering::Acquire) || state.detached.swap(true, Ordering::AcqRel) {
        return;
    }
    // Releasing a WKWebView while its compositor commits a frame can crash
    // WebKit. Keep one native view and unload the entire page on close.
    // Replace both documents so no workspace remains reachable via Back.
    // Only background mail sync survives. The next session starts afresh.
    state.events.lock().unwrap().take();
    native::control(app, "settings", &json!({"enabled":false}));
    if let Some(worker) = state.service.lock().unwrap().as_ref() {
        let _ = worker.send(json!({"command":"detach"}).to_string());
    }
    if window.hide().is_err() || window.eval("location.replace('about:blank')").is_err() {
        // A page we could not unload must not be reused.
        state.exiting.store(true, Ordering::Release);
        app.exit(1);
    }
}

#[tauri::command]
async fn window_action(
    window: WebviewWindow,
    state: State<'_, Desktop>,
    action: String,
) -> Result<(), String> {
    authorize(&window)?;
    let app = window.app_handle();
    match action.as_str() {
        "show" => {
            #[cfg(feature = "desktop-test")]
            {
                let _ = state.local;
                harness::ready(&window);
            }
            #[cfg(not(feature = "desktop-test"))]
            {
                if state.local {
                    let _ = window.maximize();
                }
                window.show().map_err(|_| "Cannot show window")?;
                let _ = window.set_focus();
            }
        }
        "check-updates" => updates::check(app),
        "startup-failed" => startup_failed(app),
        "drag" => {
            let _ = window.start_dragging();
        }
        "minimize" | "maximize" | "fullscreen" | "zoom-in" | "zoom-out" | "actual-size" => {
            let target = window.clone();
            window
                .run_on_main_thread(move || native::view_action(&target, &action))
                .map_err(|_| "Window action unavailable.")?;
        }
        "settings" if !cfg!(target_os = "macos") => native::show_settings(app),
        "quit" if !cfg!(target_os = "macos") => begin_close(app, true),
        "close" => begin_close(app, false),
        "saved" => finish_close(app, true),
        _ => return Err("Unavailable".to_owned()),
    }
    Ok(())
}

fn startup_failed(app: &AppHandle) {
    #[cfg(not(feature = "desktop-test"))]
    native::message(
        "OutreachMaxx",
        "Could not start the desktop service. Your saved workspace is unchanged.",
    );
    app.exit(1);
}

fn window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let detached = app.state::<Desktop>().detached.clone();
    let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("OutreachMaxx")
        .inner_size(1120., 760.)
        .min_inner_size(800., 600.)
        .center()
        .visible(false)
        .resizable(true)
        .incognito(true)
        .devtools(false)
        .disable_drag_drop_handler()
        .on_navigation(move |url| navigation_allowed(url, detached.load(Ordering::Acquire)))
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false);
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        // Wry sizes the titlebar from this inset. AppKit keeps a nine-point
        // border below the buttons, so 37 positions their top at 28 points.
        .traffic_light_position(tauri::LogicalPosition::new(22., 37.));
    #[cfg(windows)]
    let builder = builder.decorations(false);
    #[cfg(feature = "desktop-test")]
    let builder = harness::configure_window(builder);
    let window = builder.build()?;
    #[cfg(windows)]
    window.hide_menu()?;
    #[cfg(target_os = "linux")]
    {
        use gtk::prelude::*;
        // GTK places its menubar inside the window size. Preserve the
        // original content rectangle across themes and display scales.
        let host = window.gtk_window()?;
        let extra = window
            .default_vbox()?
            .children()
            .into_iter()
            .find_map(|child| child.downcast::<gtk::MenuBar>().ok())
            .map_or(0., |bar| {
                // Match the previous bar at standard font size. Keep the
                // user's GTK colors, contrast and larger text preferences.
                bar.set_size_request(-1, 27);
                let css = gtk::CssProvider::new();
                if css
                    .load_from_data(b"menuitem { padding-left:6px; padding-right:6px; }")
                    .is_ok()
                {
                    for item in bar.children() {
                        item.style_context()
                            .add_provider(&css, gtk::STYLE_PROVIDER_PRIORITY_APPLICATION);
                    }
                }
                bar.show_all();
                let height = f64::from(bar.preferred_height().1);
                // GTK reserves menu space inside the content area. Release
                // it on actual system fullscreen and restore it on exit.
                host.connect_window_state_event(move |_, event| {
                    let full = event
                        .new_window_state()
                        .contains(gtk::gdk::WindowState::FULLSCREEN);
                    bar.set_visible(!full);
                    gtk::glib::Propagation::Proceed
                });
                height
            });
        let (width, height) = if cfg!(feature = "desktop-test") {
            (1920., 1080.)
        } else {
            (1120., 760.)
        };
        window.set_min_size(Some(tauri::LogicalSize::new(800., 600. + extra)))?;
        window.set_size(tauri::LogicalSize::new(width, height + extra))?;
        window.center()?;
    }
    Ok(window)
}

#[cfg(target_os = "macos")]
fn reopen(app: &AppHandle) {
    let Some(state) = app.try_state::<Desktop>() else {
        return;
    };
    if state.exiting.load(Ordering::Acquire) {
        return;
    }
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if !state.detached.swap(false, Ordering::AcqRel) {
        // Do not expose an empty page while the application is reattaching.
        if state.events.lock().unwrap().is_some() {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
        return;
    }
    open_mac_page(app, Some(window));
}

// A hidden WKWebView can suspend before a cold worker finishes launching.
// Wait in the host so both success and failure are independent of the page.
// Keep AppKit responsive to Quit while Rosetta translates a new runtime.
#[cfg(target_os = "macos")]
fn open_mac_page(app: &AppHandle, previous: Option<WebviewWindow>) {
    let handle = app.clone();
    let worker = app.state::<Desktop>().service(app);
    tauri::async_runtime::spawn(async move {
        let ready = match worker {
            Ok(service) if service.ready().await.is_ok() => Some(service),
            _ => None,
        };
        let app = handle.clone();
        let result = handle.run_on_main_thread(move || {
            if app.state::<Desktop>().exiting.load(Ordering::Acquire) {
                return;
            }
            let Some(worker) = ready else {
                return startup_failed(&app);
            };
            if let Some(window) = previous {
                if worker
                    .send(json!({"command":"resume"}).to_string())
                    .is_err()
                    || window
                        .eval("location.replace('tauri://localhost/index.html')")
                        .is_err()
                {
                    startup_failed(&app);
                }
            } else if create_window(&app).is_err() {
                startup_failed(&app);
            }
        });
        if result.is_err() {
            handle.exit(1);
        }
    });
}

fn create_window(app: &AppHandle) -> tauri::Result<()> {
    let main = window(app)?;
    #[cfg(feature = "desktop-test")]
    harness::start(&main);
    #[cfg(not(feature = "desktop-test"))]
    let _ = main;
    Ok(())
}

fn initialize(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let local = false;
    #[cfg(not(feature = "desktop-test"))]
    let paths = {
        let runtime = app.path().resource_dir()?.join("runtime");
        let profile = match std::fs::read_to_string(runtime.join("channel")).as_deref() {
            Ok("development") => "OutreachMaxx Development",
            Ok("production") => "OutreachMaxx Desktop",
            _ => {
                native::message(
                    "OutreachMaxx",
                    "The application channel is missing. Reinstall OutreachMaxx.",
                );
                app.handle().exit(1);
                return Ok(());
            }
        };
        Paths {
            runtime,
            profile: app.path().config_dir()?.join(profile),
        }
    };
    #[cfg(feature = "desktop-test")]
    let paths = harness::paths(app)?;
    #[cfg(not(feature = "desktop-test"))]
    if paths.profile.join("profile-key.enc").exists()
        && !paths.profile.join("profile-key.native.json").exists()
    {
        native::message("Unlock your desktop profile", "Close the previous desktop app and run the profile importer for this channel. Your existing encrypted workspace is unchanged.");
        app.handle().exit(3);
        return Ok(());
    }
    let lease = match profile::Lease::acquire(&paths.profile) {
        Ok(lease) => lease,
        Err(error) => {
            #[cfg(not(feature = "desktop-test"))]
            native::message("OutreachMaxx", "This workspace is open in another window or unavailable. Close the other app before switching.");
            #[cfg(feature = "desktop-test")]
            eprintln!("Profile unavailable: {error}");
            #[cfg(not(feature = "desktop-test"))]
            let _ = error;
            app.handle().exit(2);
            return Ok(());
        }
    };
    let settings = native::install_menu(app.handle())?;
    app.manage(Desktop {
        paths,
        _lease: lease,
        update: Default::default(),
        service: Mutex::default(),
        events: Mutex::default(),
        settings,
        settings_enabled: AtomicBool::new(false),
        zoom: Default::default(),
        closing: Mutex::default(),
        exiting: AtomicBool::new(false),
        detached: Arc::new(AtomicBool::new(false)),
        local,
    });
    #[cfg(target_os = "macos")]
    open_mac_page(app.handle(), None);
    #[cfg(not(target_os = "macos"))]
    create_window(app.handle())?;
    Ok(())
}

#[cfg(feature = "desktop-test")]
use initialize as setup;

#[cfg(not(feature = "desktop-test"))]
fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    if initialize(app).is_err() {
        native::message("OutreachMaxx", "Could not open the application or its resources. Check the installation and try again.");
        app.handle().exit(1);
    }
    Ok(())
}

fn main() {
    let builder = tauri::Builder::default().plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(not(feature = "desktop-test"))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        attach,
        request,
        data_request,
        window_action
    ]);
    #[cfg(feature = "desktop-test")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        attach,
        request,
        data_request,
        window_action,
        harness::qa_report
    ]);
    let app = builder
        .setup(setup)
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            let app = window.app_handle();
            let state = app.state::<Desktop>();
            match event {
                WindowEvent::CloseRequested { api, .. }
                    if !state.exiting.load(Ordering::Acquire) =>
                {
                    api.prevent_close();
                    begin_close(app, false);
                }
                WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => {
                    let full = window.is_fullscreen().unwrap_or(false);
                    state.emit(json!({"event":"window:fullscreen","args":[full]}));
                    #[cfg(windows)]
                    if let Ok(maximized) = window.is_maximized() {
                        state.emit(json!({"event":"window:maximized","args":[maximized]}));
                    }
                }
                _ => {}
            }
        })
        .build(tauri::generate_context!())
        .expect("Could not initialize OutreachMaxx");
    app.run(|app, event| match event {
        RunEvent::ExitRequested {
            code: None, api, ..
        } => {
            let Some(state) = app.try_state::<Desktop>() else {
                return;
            };
            if !state.exiting.load(Ordering::Acquire) {
                api.prevent_exit();
                begin_close(app, true);
            }
        }
        RunEvent::Exit => {
            if let Some(state) = app.try_state::<Desktop>() {
                if let Some(worker) = state.service.lock().unwrap().take() {
                    worker.stop();
                }
            }
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen {
            has_visible_windows: false,
            ..
        } => reopen(app),
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn app_origin_only() {
        let local = if cfg!(windows) {
            "http://tauri.localhost/index.html"
        } else {
            "tauri://localhost/index.html"
        };
        assert!(allowed(&Url::parse(local).unwrap()));
        assert!(!navigation_allowed(&Url::parse(local).unwrap(), true));
        let blank = Url::parse("about:blank").unwrap();
        assert!(!allowed(&blank));
        assert!(!navigation_allowed(&blank, false));
        assert_eq!(navigation_allowed(&blank, true), cfg!(target_os = "macos"));
        for url in [
            "https://example.org/",
            "tauri://localhost.evil/",
            "file:///index.html",
            "tauri://localhost/other.html",
        ] {
            let url = Url::parse(url).unwrap();
            assert!(!allowed(&url));
            assert!(!navigation_allowed(&url, true));
        }
    }
}
