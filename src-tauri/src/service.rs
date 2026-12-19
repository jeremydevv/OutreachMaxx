use serde::Deserialize;
use serde_json::{json, value::RawValue, Value};
use std::{
    collections::{HashMap, HashSet},
    env,
    io::{BufRead, BufReader, Read, Write},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc::{sync_channel, SyncSender},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{ipc::Response, AppHandle, Manager};
use tokio::sync::{oneshot, watch};

const INTERRUPTED: &str = "The desktop service stopped. Check Sent before retrying any delivery.";
const BUSY: &str = "Wait for the current desktop operation to finish.";
// The 32 million character workspace can include non-ASCII text and JSON escaping.
const MAX_FRAME: u64 = 142 * 1024 * 1024;
const MAX_PENDING: usize = 128;
const MAX_QUEUED_BYTES: usize = 144 * 1024 * 1024;

type ResultTx = oneshot::Sender<Result<String, String>>;

#[derive(Deserialize)]
struct Frame<'a> {
    id: Option<u64>,
    #[serde(borrow)]
    result: Option<&'a RawValue>,
    error: Option<String>,
    event: Option<&'a str>,
    control: Option<&'a str>,
    host: Option<u64>,
}

#[derive(Default)]
struct Pending {
    requests: HashMap<u64, (usize, ResultTx)>,
    bytes: usize,
}

enum Lifecycle {
    Starting,
    Ready(HashSet<String>),
    Stopped,
}

pub struct Service {
    child: Mutex<Option<Child>>,
    #[cfg(windows)]
    job: Mutex<Option<std::os::windows::io::OwnedHandle>>,
    input: SyncSender<String>,
    next_id: AtomicU64,
    pending: Mutex<Pending>,
    pub dead: AtomicBool,
    lifecycle: watch::Sender<Lifecycle>,
}

pub struct Paths {
    pub runtime: PathBuf,
    pub profile: PathBuf,
}

fn runtime_command(paths: &Paths) -> Command {
    let mut command =
        Command::new(
            paths
                .runtime
                .join(if cfg!(windows) { "node.exe" } else { "node" }),
        );
    command
        .arg("--no-global-search-paths")
        .arg("--no-warnings")
        .arg(paths.runtime.join("service/main/index.cjs"))
        .arg(&paths.profile)
        .arg(system_version())
        .current_dir(&paths.runtime)
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    // Never inherit Node loaders, development configuration, GitHub credentials
    // or unrelated API keys from the process that launched the app.
    for key in [
        "HOME",
        "USER",
        "USERPROFILE",
        "LOCALAPPDATA",
        "APPDATA",
        "SystemRoot",
        "WINDIR",
        "TEMP",
        "TMP",
        "TMPDIR",
        "LANG",
        "LC_ALL",
        "TZ",
        "DBUS_SESSION_BUS_ADDRESS",
        "XDG_RUNTIME_DIR",
        "XDG_CONFIG_HOME",
        "OUTREACH_GMAIL_CLIENT_ID",
        "OUTREACH_GMAIL_CLIENT_SECRET",
        "OUTREACH_OUTLOOK_CLIENT_ID",
    ] {
        if let Some(value) = env::var_os(key) {
            command.env(key, value);
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command
            .process_group(0)
            .env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin");
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    #[cfg(feature = "desktop-test")]
    {
        for name in [
            "OUTREACH_GMAIL_CLIENT_ID",
            "OUTREACH_GMAIL_CLIENT_SECRET",
            "OUTREACH_OUTLOOK_CLIENT_ID",
        ] {
            command.env_remove(name);
        }
        crate::harness::configure_service(&mut command);
    }
    command
}

fn system_version() -> String {
    #[cfg(target_os = "macos")]
    if let Ok(out) = Command::new("/usr/bin/sw_vers")
        .arg("-productVersion")
        .output()
    {
        return String::from_utf8_lossy(&out.stdout).trim().to_owned();
    }
    String::new()
}

impl Service {
    pub fn start(app: &AppHandle, paths: &Paths) -> Result<Arc<Self>, String> {
        if !paths.runtime.join("service/main/index.cjs").is_file() {
            return Err("The desktop service is missing. Reinstall OutreachMaxx.".into());
        }
        let mut child = runtime_command(paths)
            .spawn()
            .map_err(|_| "Cannot start the desktop service.")?;
        #[cfg(windows)]
        let job = match crate::worker_job::bind(&child) {
            Ok(job) => job,
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("Cannot supervise the desktop service.".into());
            }
        };
        let mut writer = child.stdin.take().unwrap();
        let reader = child.stdout.take().unwrap();
        let (input, queue) = sync_channel::<String>(MAX_PENDING + 16);
        let service = Arc::new(Self {
            child: Mutex::new(Some(child)),
            #[cfg(windows)]
            job: Mutex::new(Some(job)),
            input,
            next_id: AtomicU64::new(1),
            pending: Mutex::default(),
            dead: AtomicBool::new(false),
            lifecycle: watch::channel(Lifecycle::Starting).0,
        });
        let weak = Arc::downgrade(&service);
        thread::spawn(move || {
            while let Ok(line) = queue.recv() {
                if writeln!(writer, "{line}").is_err() {
                    if let Some(s) = weak.upgrade() {
                        s.disconnect();
                    }
                    break;
                }
            }
        });
        let app = app.clone();
        let s = service.clone();
        thread::spawn(move || {
            let mut input = BufReader::new(reader);
            let mut line = String::new();
            loop {
                line.clear();
                let Ok(size) = (&mut input).take(MAX_FRAME).read_line(&mut line) else {
                    break;
                };
                if size == 0 || !line.ends_with('\n') || !s.receive(&app, &line) {
                    break;
                }
                if line.capacity() > 1024 * 1024 {
                    line = String::new();
                }
            }
            s.disconnect();
            s.reap();
        });
        Ok(service)
    }

    // A spawned process may fail before opening SQLite or registering handlers.
    // Do not display an empty welcome screen or accept work until it is ready.
    pub async fn ready(self: &Arc<Self>) -> Result<(), String> {
        let mut state = self.lifecycle.subscribe();
        // The first launch of a new Intel runtime under Rosetta can spend
        // more than 15 seconds in translation before the worker runs.
        #[cfg(all(target_os = "macos", target_arch = "x86_64"))]
        let limit = Duration::from_secs(45);
        #[cfg(not(all(target_os = "macos", target_arch = "x86_64")))]
        let limit = Duration::from_secs(12);
        let status =
            tokio::time::timeout(limit, state.wait_for(|s| !matches!(s, Lifecycle::Starting)))
                .await;
        match status {
            Ok(Ok(value)) if matches!(*value, Lifecycle::Ready(_)) => Ok(()),
            Err(_) => {
                self.disconnect();
                let worker = self.clone();
                tauri::async_runtime::spawn_blocking(move || worker.reap());
                Err("The desktop service did not start in time.".into())
            }
            _ => Err(INTERRUPTED.into()),
        }
    }

    pub fn send(&self, line: String) -> Result<(), String> {
        if self.dead.load(Ordering::Acquire) {
            return Err(INTERRUPTED.into());
        }
        self.input.try_send(line).map_err(|_| BUSY.to_owned())
    }

    pub async fn request(
        self: &Arc<Self>,
        method: &str,
        payload: &str,
    ) -> Result<Response, String> {
        validate(method, payload)?;
        self.ready().await?;
        if !matches!(&*self.lifecycle.borrow(), Lifecycle::Ready(methods) if methods.contains(method))
        {
            return Err("Unavailable".into());
        }
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        {
            let mut pending = self.pending.lock().unwrap();
            if pending.requests.len() >= MAX_PENDING
                || pending.bytes + payload.len() > MAX_QUEUED_BYTES
            {
                return Err(BUSY.into());
            }
            pending.bytes += payload.len();
            pending.requests.insert(id, (payload.len(), tx));
        }
        // The payload has been validated as exactly one JSON array without CR/LF.
        // Preserve it verbatim to avoid materialising every contact in Rust.
        let line = format!(r#"{{"id":{id},"method":"{method}","args":{payload}}}"#);
        if let Err(e) = self.send(line) {
            self.take(id);
            return Err(e);
        }
        rx.await
            .map_err(|_| INTERRUPTED.to_owned())?
            .map(Response::new)
    }

    fn take(&self, id: u64) -> Option<ResultTx> {
        let mut pending = self.pending.lock().unwrap();
        let (bytes, tx) = pending.requests.remove(&id)?;
        pending.bytes -= bytes;
        Some(tx)
    }

    fn receive(self: &Arc<Self>, app: &AppHandle, line: &str) -> bool {
        let Ok(frame) = serde_json::from_str::<Frame>(line) else {
            return false;
        };
        if let Some(id) = frame.id {
            if let Some(tx) = self.take(id) {
                let result = match frame.error {
                    Some(error) => Err(error),
                    None => Ok(frame.result.map_or("null", RawValue::get).to_owned()),
                };
                let _ = tx.send(result);
            }
            return true;
        }
        let Ok(message) = serde_json::from_str::<Value>(line) else {
            return false;
        };
        if let Some(host) = frame.host {
            let s = self.clone();
            let app = app.clone();
            thread::spawn(move || {
                let result = crate::native::perform(&app, &message);
                let _ = s.send(json!({"host":host, "result":result}).to_string());
            });
        } else if frame.event.is_some() {
            app.state::<crate::Desktop>().emit(message);
        } else if let Some(control) = frame.control {
            if control == "ready" {
                let Ok(methods) =
                    serde_json::from_value::<HashSet<String>>(message["methods"].clone())
                else {
                    return false;
                };
                if methods.is_empty()
                    || !self.lifecycle.send_if_modified(|state| {
                        if !matches!(*state, Lifecycle::Starting) {
                            return false;
                        }
                        *state = Lifecycle::Ready(methods);
                        true
                    })
                {
                    return false;
                }
            } else {
                crate::native::control(app, control, &message);
            }
        } else {
            return false;
        }
        true
    }

    fn disconnect(&self) {
        if !self.dead.swap(true, Ordering::AcqRel) {
            self.lifecycle.send_replace(Lifecycle::Stopped);
            let mut pending = self.pending.lock().unwrap();
            for (_, (_, tx)) in pending.requests.drain() {
                let _ = tx.send(Err(INTERRUPTED.into()));
            }
            pending.bytes = 0;
        }
    }

    fn reap(&self) {
        let mut slot = self.child.lock().unwrap();
        let Some(mut child) = slot.take() else { return };
        if !matches!(child.try_wait(), Ok(Some(_))) {
            let _ = child.kill();
            let _ = child.wait();
        }
        #[cfg(unix)]
        // The child was placed in a private process group. Its model and search
        // helpers must not outlive it even if it exited abnormally.
        unsafe {
            libc::kill(-(child.id() as i32), libc::SIGTERM);
        }
        #[cfg(windows)]
        drop(self.job.lock().unwrap().take());
    }

    pub fn stop(&self) {
        if self.dead.load(Ordering::Acquire) {
            return self.reap();
        }
        let _ = self.send(r#"{"command":"shutdown"}"#.into());
        let until = Instant::now() + Duration::from_secs(4);
        while Instant::now() < until && !self.dead.load(Ordering::Acquire) {
            thread::sleep(Duration::from_millis(15));
        }
        self.disconnect();
        self.reap();
    }
}

fn validate(method: &str, payload: &str) -> Result<(), String> {
    let Some((domain, name)) = method.split_once(':') else {
        return Err("Unavailable".into());
    };
    if !matches!(
        domain,
        "spaces" | "account" | "onboarding" | "email" | "workspace" | "desk"
    ) || name.is_empty()
        || name.len() > 40
        || !name.bytes().all(|b| b.is_ascii_lowercase() || b == b'-')
    {
        return Err("Unavailable".into());
    }
    let max = match method {
        "spaces:save" => MAX_FRAME as usize - 512,
        "spaces:file" => 13_981_020,
        "spaces:prepare" => 9_000_000,
        "spaces:search" => 4_800_000,
        "spaces:generate" => 2_400_000,
        _ => 195_000,
    };
    if payload.len() > max {
        return Err("This request is too large.".into());
    }
    if !payload.starts_with('[')
        || !payload.ends_with(']')
        || payload.contains(['\r', '\n'])
        || serde_json::from_str::<&RawValue>(payload).is_err()
    {
        return Err("Invalid desktop request.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn framing_is_not_another_request() {
        for invalid in [
            r#"[],"command":"recover","args":[]"#,
            "[]\n[]",
            "[]\r",
            "null",
            "[1]]",
            "[{}",
        ] {
            assert!(validate("spaces:save", invalid).is_err());
        }
        assert!(validate("spaces:save", r#"[{"json":"a\nb"}]"#).is_ok());
        for invalid in [
            "host:external",
            "spaces:save\"",
            "desk:",
            "email:one:two",
            "native:open",
        ] {
            assert!(validate(invalid, "[]").is_err());
        }
    }
}
