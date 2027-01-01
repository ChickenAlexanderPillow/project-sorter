//! Own the child and IPC only. All jobs and recovery records belong to JSONL v2.
use crate::{
    audio_paths::{ProjectPaths, Routes},
    audio_runtime as runtime,
};
use serde_json::{json, Value};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, Stdio},
    sync::{mpsc, Arc, Mutex},
    thread,
    time::Duration,
};
use tauri::{Emitter, Manager};
type Result<T> = std::result::Result<T, String>;
fn err(e: impl ToString) -> String {
    e.to_string()
}
#[derive(Default)]
pub struct Audio(Mutex<Option<Process>>, Mutex<Option<ProjectPaths>>);
impl Audio {
    fn display(&self, msg: &mut Value) {
        if let Ok(paths) = self.1.lock() {
            if let Some(paths) = paths.as_ref() {
                paths.display_paths(msg);
            }
        }
    }
}
struct Process {
    child: Child,
    weights: bool,
    pending: Arc<Mutex<std::collections::HashSet<String>>>,
}
impl Process {
    fn send(&mut self, cmd: &Value) -> Result<()> {
        writeln!(self.child.stdin.as_mut().ok_or("Worker stopped")?, "{cmd}").map_err(err)
    }
    fn close(mut self) {
        let _ = self.send(&json!({"v":2,"command":"shutdown"}));
        self.child.stdin.take();
        let _ = self.child.wait();
    }
}
pub fn shutdown(app: &tauri::AppHandle) {
    if let Ok(mut guard) = app.state::<Audio>().0.lock() {
        if let Some(process) = guard.take() {
            process.close()
        }
    }
}
fn start(app: &tauri::AppHandle) -> Result<Process> {
    let root = runtime::active(app)?;
    let weights = runtime::verify(app, &root, false)?;
    let mut cmd = runtime::worker_command(&root)?;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = cmd
        .current_dir(&root)
        .arg("--state")
        .arg(runtime::base(app)?.join("queue"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(err)?;
    let stderr = child.stderr.take().unwrap();
    let diagnostic = Arc::new(Mutex::new(String::new()));
    let last = diagnostic.clone();
    thread::spawn(move || {
        for line in BufReader::new(stderr).lines().map_while(|r| r.ok()) {
            *last.lock().unwrap() = line;
        }
    });
    let stdout = child.stdout.take().unwrap();
    let handle = app.clone();
    let (tx, rx) = mpsc::channel();
    let pending = Arc::new(Mutex::new(std::collections::HashSet::<String>::new()));
    let markers = pending.clone();
    thread::spawn(move || {
        let mut stopped = false;
        let mut valid = false;
        for line in BufReader::new(stdout).lines().map_while(|r| r.ok()) {
            let Ok(mut msg) = serde_json::from_str::<Value>(&line) else {
                break;
            };
            if msg["v"] != 2 {
                break;
            }
            let event = msg["event"].as_str().unwrap_or("");
            if !valid {
                if event == "worker_error" {
                    let _ = handle.emit("audio", &msg);
                    continue;
                }
                valid =
                    event == "ready" && msg["runtime"] == runtime::VERSION && msg["frozen"] == true;
                let _ = tx.send(valid);
                if !valid {
                    break;
                }
            }
            if matches!(event, "enqueued" | "worker_error") {
                if let Some(id) = msg["request_id"].as_str() {
                    markers.lock().unwrap().remove(id);
                }
            }
            stopped = event == "shutdown";
            handle.state::<Audio>().display(&mut msg);
            let _ = handle.emit("audio", &msg);
        }
        if !stopped {
            let _ = tx.send(false);
            let _=handle.emit("audio",json!({"event":"disconnected","error":format!("Audio worker stopped. Check the queue and resume interrupted jobs. {}",diagnostic.lock().unwrap())}));
        }
    });
    let process = Process {
        child,
        weights,
        pending,
    };
    if rx.recv_timeout(Duration::from_secs(90)) != Ok(true) {
        process.close();
        return Err("Audio worker did not report a compatible ready state. Check for another queue owner or repair audio.".into());
    }
    Ok(process)
}
fn queue_record(dir: &Path, id: &str) -> Result<Value> {
    if id.is_empty() || !id.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-') {
        return Err("Unknown audio job.".into());
    }
    serde_json::from_slice(&fs::read(dir.join(format!("job-{id}.json"))).map_err(err)?).map_err(err)
}
fn busy(dir: &Path) -> Result<bool> {
    for entry in fs::read_dir(dir).map_err(err)? {
        let e = entry.map_err(err)?;
        let name = e.file_name();
        if let Some(id) = name
            .to_string_lossy()
            .strip_prefix("job-")
            .and_then(|s| s.strip_suffix(".json"))
        {
            if let Ok(r) = queue_record(dir, id) {
                if matches!(r["state"].as_str(), Some("running" | "queued")) {
                    return Ok(true);
                }
            }
        }
    }
    Ok(false)
}
fn project(app: &tauri::AppHandle) -> Result<PathBuf> {
    app.state::<Arc<Mutex<crate::WatchState>>>()
        .lock()
        .map_err(err)?
        .project
        .clone()
        .ok_or("Wait for Pepper to open the project.".into())
}
fn routes(app: &tauri::AppHandle, input: &Value) -> Result<Routes> {
    let client = Path::new(input["clientPath"].as_str().ok_or("Choose a client.")?);
    let routes = Routes::resolve(&project(app)?, client)?;
    *app.state::<Audio>().1.lock().map_err(err)? = Some(routes.paths.clone());
    Ok(routes)
}
fn check_restore(app: &tauri::AppHandle, record: &Value) -> Result<()> {
    let plan = &record["plan"];
    let raw = Path::new(plan["raw_dir"].as_str().ok_or("Invalid raw path")?);
    let clean = Path::new(plan["clean_dir"].as_str().ok_or("Invalid destination")?);
    let mut client = raw.parent();
    while let Some(dir) = client {
        if let Ok(r) = Routes::resolve(&project(app)?, dir) {
            if r.raw == raw && r.clean == clean {
                for t in plan["tracks"].as_array().ok_or("Missing tracks")? {
                    let path =
                        Path::new(t["source"]["path"].as_str().ok_or("Missing audio source")?);
                    let kind = r.source(path)?;
                    r.completed(path, kind)?;
                    if kind != t["kind"] {
                        return Err("Audio routes changed. Preview again.".into());
                    }
                }
                *app.state::<Audio>().1.lock().map_err(err)? = Some(r.paths.clone());
                return r.probe();
            }
        }
        client = dir.parent();
    }
    Err("Open the original project and restore its audio folders before retrying.".into())
}
#[tauri::command]
pub async fn audio_command(app: tauri::AppHandle, input: Value) -> Result<Value> {
    crate::background::run(move || dispatch(&app, input)).await?
}
fn dispatch(app: &tauri::AppHandle, input: Value) -> Result<Value> {
    let action = input["command"].as_str().ok_or("Choose an audio action.")?;
    if matches!(action, "audition" | "waveform") {
        let routes = routes(app, &input)?;
        let mut reply = crate::audio_preview::inspect(app, &routes, &input)?;
        routes.paths.display_paths(&mut reply);
        return Ok(reply);
    }
    if action == "info" {
        return runtime::manage(app, action);
    }
    let queue = runtime::base(app)?.join("queue");
    let mut cmd = json!({"command":action,"request_id":input["request_id"],"v":2});
    match action {
        "preview" | "confirm" => {
            let paths = routes(app, &input)?;
            cmd["request"] = paths.request(&input)?;
            if action == "confirm" {
                paths.probe()?;
                cmd["confirmation"] = input["confirmation"].clone()
            }
        }
        "cancel" | "resume" | "retry" => {
            if let Some(id) = input["batch_id"].as_str() {
                if action != "cancel" {
                    check_restore(app, &queue_record(&queue, id)?)?
                }
                cmd["batch_id"] = json!(id);
                cmd["index"] = input["index"].clone();
                cmd["sync_only"] = json!(input["sync_only"] == true);
            } else if action != "resume" {
                return Err("Select an audio job.".into());
            }
        }
        "background" => cmd["enabled"] = json!(input["enabled"] == true),
        "install" | "update" | "disable" | "enable" | "rollback" | "restore" | "pause" | "status" => {}
        _ => return Err("Use preview and confirm to submit audio.".into()),
    }
    let state = app.state::<Audio>();
    let mut guard = state.0.lock().map_err(err)?;
    if let Some(p) = guard.as_mut() {
        if p.child.try_wait().map_err(err)?.is_some() {
            *guard = None
        }
    }
    if matches!(action, "install" | "update" | "disable" | "enable" | "rollback") {
        if let Some(p) = guard.as_ref() {
            if !p.pending.lock().map_err(err)?.is_empty() || busy(&queue)? {
                return Err("Finish or cancel audio work first.".into());
            }
        }
        if let Some(p) = guard.take() {
            p.close()
        }
        return runtime::manage(app, action);
    }
    if action == "restore" {
        // A renderer reload can reconnect to an existing worker. Cold launch
        // only displays durable history. Only the worker may resume a record.
        if guard.is_none() {
            let mut jobs = Vec::new();
            for entry in fs::read_dir(&queue).map_err(err)? {
                let name = entry.map_err(err)?.file_name();
                let n = name.to_string_lossy();
                let Some(id) = n.strip_prefix("job-").and_then(|s| s.strip_suffix(".json")) else {
                    continue;
                };
                let Ok(mut job) = queue_record(&queue, id) else {
                    continue;
                };
                if job["v"] != 2
                    || job["id"] != id
                    || !job["plan"]["tracks"].is_array()
                    || !job["files"].is_array()
                    || !job["warnings"].is_array()
                    || job["plan"]["tracks"].as_array().map(Vec::len)
                        != job["files"].as_array().map(Vec::len)
                {
                    continue;
                }
                if matches!(job["state"].as_str(), Some("running" | "queued")) {
                    job["state"] = json!("interrupted")
                }
                state.display(&mut job);
                jobs.push(job);
            }
            jobs.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
            app.emit(
                "audio",
                json!({"event":"status","paused":false,"background":false,"jobs":jobs}),
            )
            .map_err(err)?;
            return Ok(Value::Null);
        }
        cmd["command"] = json!("status");
    }
    if guard.is_none() {
        *guard = Some(start(app)?)
    }
    let p = guard.as_mut().unwrap();
    if matches!(action, "confirm" | "retry") || action == "resume" && cmd.get("batch_id").is_some()
    {
        let id = cmd["request_id"].as_str().ok_or("Missing request ID")?;
        if !p.pending.lock().map_err(err)?.insert(id.to_string()) {
            return Err("Already submitting this job.".into());
        }
    }
    if let Err(e) = p.send(&cmd) {
        if let Some(id) = cmd["request_id"].as_str() {
            p.pending.lock().map_err(err)?.remove(id);
        }
        return Err(e);
    }
    Ok(json!({"weights":p.weights,"pid":p.child.id(),"driver":driver_present()}))
}

// A lightweight driver presence hint only. CUDA is checked on the engine owner thread.
fn driver_present() -> bool {
    #[cfg(windows)]
    {
        return std::env::var_os("SystemRoot")
            .is_some_and(|root| PathBuf::from(root).join("System32/nvcuda.dll").is_file())
            && std::env::var("CUDA_VISIBLE_DEVICES").map_or(true, |v| !v.is_empty() && v != "-1");
    }
    #[cfg(not(windows))]
    {
        // Cleanup is optional on Mac. Sync does not need this hint.
        std::process::Command::new("sh")
            .args(["-c", "command -v resemble-enhance >/dev/null"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|status| status.success())
            .unwrap_or(false)
    }
}
