// Included exclusively in the desktop-test binary. Commands use the parent's
// stdin, never a socket or an application URL.
use crate::{Desktop, Paths};
use serde_json::{json, Value};
use std::{
    env,
    io::{self, BufRead, Write},
    path::PathBuf,
    process::Command,
    thread,
};
use tauri::{AppHandle, LogicalSize, Manager, WebviewWindow, WebviewWindowBuilder, Wry};

fn root() -> PathBuf {
    let root = PathBuf::from(env::var_os("OMX_TEST_ROOT").expect("isolated test directory"));
    assert!(
        root.is_absolute()
            && root
                .file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("omx-tauri-")
    );
    assert!(root.join("fixture.json").is_file());
    root
}

pub fn paths(app: &mut tauri::App) -> Result<Paths, Box<dyn std::error::Error>> {
    #[cfg(target_os = "macos")]
    app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    app.set_theme(Some(if env::var_os("OMX_TEST_DARK").is_some() {
        tauri::Theme::Dark
    } else {
        tauri::Theme::Light
    }));
    let dir = root();
    Ok(Paths {
        runtime: dir.join("runtime"),
        profile: dir.join("profile"),
    })
}

pub fn configure_service(cmd: &mut Command) {
    cmd.env("OUTREACH_TEST_STATE", root().join("fixture.json"));
    if let Ok(port) = env::var("OUTREACH_DIRECTORY_FIXTURE") {
        cmd.env("OUTREACH_DIRECTORY_FIXTURE", port);
    }
    cmd.stderr(std::process::Stdio::inherit());
}

pub fn configure_window(
    b: WebviewWindowBuilder<'_, Wry, AppHandle>,
) -> WebviewWindowBuilder<'_, Wry, AppHandle> {
    b.inner_size(1920.,1080.).focused(false)
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
        .initialization_script(
        r#"window.addEventListener("error",e=>window.__TAURI_INTERNALS__.invoke("qa_report",{value:{error:String(e.message).slice(0,200)}}));"#)
}

pub fn ready(_: &WebviewWindow) {
    report(json!({"ready":true}));
}

#[tauri::command]
pub fn qa_report(value: Value) {
    report(value);
}

fn report(value: Value) {
    println!("OMX {value}");
    let _ = io::stdout().flush();
}

#[cfg(target_os = "macos")]
fn screenshot(window: &WebviewWindow, id: u64) {
    use std::ffi::{c_char, c_void, CString};
    extern "C" {
        fn omx_snapshot(view: *mut c_void, target: *const c_char, id: u64);
    }
    let dest = CString::new(root().join("screen.png").to_string_lossy().as_bytes()).unwrap();
    window
        .with_webview(move |web| unsafe {
            omx_snapshot(web.inner(), dest.as_ptr(), id);
        })
        .unwrap();
}

pub fn start(window: &WebviewWindow) {
    let app = window.app_handle().clone();
    thread::spawn(move || {
        for line in io::stdin().lock().lines().map_while(Result::ok) {
            let input: Value = serde_json::from_str(&line).unwrap();
            let id = input["id"].as_u64().unwrap();
            let kind = input["kind"].as_str();
            if kind == Some("state") {
                let state = app.state::<Desktop>();
                let worker = state.service.lock().unwrap().clone();
                let alive = worker.is_some_and(|service| {
                    !service.dead.load(std::sync::atomic::Ordering::Acquire)
                });
                report(json!({"id":id,"result":{
                  "window":app.get_webview_window("main").is_some(),
                  "unloaded":state.detached.load(std::sync::atomic::Ordering::Acquire) &&
                    app.get_webview_window("main").is_some_and(|w|
                        w.url().is_ok_and(|url| url.as_str() == "about:blank") &&
                        w.is_visible().is_ok_and(|visible| !visible)
                    ),
                  "settings": state.settings.is_enabled().unwrap(),
                  "attached":state.events.lock().unwrap().is_some(),
                  "pending":state.closing.lock().unwrap().is_some(),
                  "worker":alive
                }}));
                continue;
            }
            #[cfg(target_os = "macos")]
            if kind == Some("reopen") {
                let handle = app.clone();
                app.run_on_main_thread(move || crate::reopen(&handle))
                    .unwrap();
                report(json!({"id":id,"result":true}));
                continue;
            }
            if kind == Some("quit") {
                report(json!({"id":id,"result":true}));
                crate::begin_close(&app, true);
                continue;
            }
            let Some(window) = app.get_webview_window("main") else {
                report(json!({"id":id,"error":"No window"}));
                continue;
            };
            match kind {
                Some("eval") => {
                    let script = input["source"].as_str().unwrap();
                    let code = format!(
                        r#"(async()=>{{let value;try{{const result=await ({script});value={{id:{id},result:result??null}};}}catch(e){{value={{id:{id},error:String(e?.message??e).slice(0,600)}}}} window.__TAURI_INTERNALS__.invoke("qa_report",{{value}});}})()"#
                    );
                    if window.eval(code).is_err() {
                        report(json!({"id":id,"error":"evaluation failed"}));
                    }
                    continue;
                }
                Some("size") => window
                    .set_size(LogicalSize::new(
                        input["width"].as_f64().unwrap(),
                        input["height"].as_f64().unwrap(),
                    ))
                    .unwrap(),
                #[cfg(target_os = "macos")]
                Some("snap") => {
                    screenshot(&window, id);
                    continue;
                }
                #[cfg(target_os = "macos")]
                Some("view-menu") => {
                    use std::ffi::{c_char, CString};
                    extern "C" {
                        fn omx_view_menu(name: *const c_char) -> bool;
                    }
                    let name = CString::new(input["name"].as_str().unwrap()).unwrap();
                    window
                        .run_on_main_thread(move || {
                            let performed = unsafe { omx_view_menu(name.as_ptr()) };
                            report(json!({"id":id,"result":performed}));
                        })
                        .unwrap();
                    continue;
                }
                #[cfg(target_os = "macos")]
                Some("native-close") => window.close().unwrap(),
                Some("close") => crate::begin_close(window.app_handle(), false),
                Some("visible") => {
                    report(json!({"id":id, "result":window.is_visible().unwrap()}));
                    continue;
                }
                Some("show") => window.show().unwrap(),
                Some("hide") => window.hide().unwrap(),
                Some("fullscreen") => window
                    .set_fullscreen(input["state"].as_bool().unwrap())
                    .unwrap(),
                // Exercise the same channel as a fullscreen resize without
                // moving the user's active desktop to a new macOS Space.
                Some("display-mode") => {
                    window.state::<Desktop>().emit(json!({
                        "event":"window:fullscreen",
                        "args":[input["full"].as_bool().unwrap()]
                    }));
                }
                Some("settings") => {
                    let state = window.state::<Desktop>();
                    if state.settings.is_enabled().unwrap() {
                        state.emit(json!({"event":"spaces:open-settings","args":[]}));
                    }
                }
                Some("exit") => break,
                _ => {
                    report(json!({"id":id, "error":"Unknown operation"}));
                    continue;
                }
            }
            report(json!({"id":id,"result":true}));
        }
        app.exit(0);
    });
}
