use rfd::{MessageButtons, MessageDialog, MessageDialogResult};
use semver::Version;
use serde::Deserialize;
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::Duration,
};
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Default)]
pub struct State {
    pub busy: AtomicBool,
    pub pending: Mutex<Option<(Update, Vec<u8>)>>,
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    draft: bool,
    prerelease: bool,
}

fn latest(releases: Vec<Release>, current: &Version) -> Option<Version> {
    releases
        .into_iter()
        .filter(|r| !r.draft && (!r.prerelease || !current.pre.is_empty()))
        .filter_map(|r| r.tag_name.strip_prefix('v')?.parse::<Version>().ok())
        .filter(|v| {
            v.build.is_empty() && (v.pre.is_empty() || !current.pre.is_empty()) && v > current
        })
        .max()
}

pub fn notice(text: &str) {
    MessageDialog::new()
        .set_title("OutreachMaxx Updates")
        .set_description(text)
        .show();
}

pub fn check(app: &AppHandle) {
    if app.config().identifier != "org.outreachmaxx.desktop" || cfg!(feature = "desktop-test") {
        return notice("Development builds do not receive production updates.");
    }
    if app
        .state::<super::Desktop>()
        .update
        .busy
        .swap(true, Ordering::AcqRel)
    {
        return notice("An update check or download is already in progress.");
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let result = run(&app).await;
        let state = app.state::<super::Desktop>();
        match result {
            Ok(Some(package)) => {
                if state.closing.lock().unwrap().is_none() && !state.exiting.load(Ordering::Acquire)
                {
                    *state.update.pending.lock().unwrap() = Some(package);
                    super::begin_close(&app, true);
                    return;
                }
            }
            Err(_) => notice(
                "Could not check or verify this release. Check your connection and try again.",
            ),
            _ => {}
        }
        state.update.busy.store(false, Ordering::Release);
    });
}

async fn run(
    app: &AppHandle,
) -> Result<Option<(Update, Vec<u8>)>, Box<dyn std::error::Error + Send + Sync>> {
    let current = &app.package_info().version;
    let releases = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .user_agent("OutreachMaxx")
        .build()?
        .get("https://api.github.com/repos/jeremydevv/OutreachMaxx/releases?per_page=100")
        .send()
        .await?
        .error_for_status()?
        .json::<Vec<Release>>()
        .await?;
    let Some(version) = latest(releases, current) else {
        notice(&format!("OutreachMaxx {current} is up to date."));
        return Ok(None);
    };
    let base = format!("https://github.com/jeremydevv/OutreachMaxx/releases/download/v{version}/");
    let update = app
        .updater_builder()
        .endpoints(vec![format!("{base}latest.json").parse()?])?
        .timeout(Duration::from_secs(600))
        .build()?
        .check()
        .await?
        .ok_or("missing update")?;
    if update.version != version.to_string() || !update.download_url.as_str().starts_with(&base) {
        return Err("unexpected release".into());
    }
    #[cfg(target_os = "linux")]
    if app.env().appimage.is_none() {
        notice(&format!("OutreachMaxx {version} is available. Use the package manager to update this installation."));
        return Ok(None);
    }
    let yes = MessageDialog::new()
        .set_title("OutreachMaxx Update")
        .set_description(format!(
            "Update OutreachMaxx from {current} to {version}? The app will verify the download, save your work and restart."
        ))
        .set_buttons(MessageButtons::OkCancelCustom(
            "Update and Restart".into(),
            "Later".into(),
        ))
        .show();
    if yes != MessageDialogResult::Custom("Update and Restart".into()) {
        return Ok(None);
    }
    let bytes = update.download(|_, _| {}, || {}).await?;
    Ok(Some((update, bytes)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn release_channels() {
        let versions = || {
            serde_json::from_str(r#"[{"tag_name":"v1.2.0","draft":false,"prerelease":false},{"tag_name":"v1.3.0-beta.2","draft":false,"prerelease":true},{"tag_name":"v2.0.0","draft":true,"prerelease":false}]"#).unwrap()
        };
        for (installed, want) in [
            ("1.0.0", Some("1.2.0")),
            ("1.2.0", None),
            ("1.3.0-beta.1", Some("1.3.0-beta.2")),
            ("1.4.0", None),
        ] {
            assert_eq!(
                latest(versions(), &Version::parse(installed).unwrap())
                    .map(|v| v.to_string())
                    .as_deref(),
                want
            );
        }
    }
}
