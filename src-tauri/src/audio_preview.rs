//! Per-stream PCM audition. No mixing, no writes into client folders.
use crate::{audio_paths::Routes, audio_runtime as runtime};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Mutex, OnceLock},
    time::SystemTime,
};
type Result<T> = std::result::Result<T, String>;
fn err(e: impl ToString) -> String {
    e.to_string()
}
pub fn streams(path: &Path) -> Result<Vec<Value>> {
    let data = crate::ingest::recording_metadata::probe(path, || Ok(()))?;
    let streams = data["streams"].as_array().ok_or("No streams")?;
    if streams.len() < 2
        || streams.iter().any(|s| {
            s["codec_type"] != "audio"
                || s["channels"] != 1
                || s["codec_name"] != "pcm_s24le"
                || s["sample_rate"] != "48000"
        })
    {
        return Err("Expected a synced audio-only MOV with multiple mono PCM24 streams.".into());
    }
    Ok(streams.clone())
}
fn manifest(path: &Path) -> Result<Value> {
    let data: Value =
        serde_json::from_slice(&fs::read(format!("{}.json", path.display())).map_err(err)?)
            .map_err(err)?;
    if data["schema"] != 2 || data["state"] != "complete" || data["sha256"] != runtime::hash(path)?
    {
        return Err("Output changed. Preview again before comparing.".into());
    }
    Ok(data)
}
fn source(routes: &Routes, t: &Value) -> Option<PathBuf> {
    let p = PathBuf::from(t["path"].as_str()?);
    routes.source(&p).ok()?;
    (runtime::hash(&p).ok()? == t["sha256"].as_str()?).then_some(p)
}
#[path = "audio_peaks.rs"]
mod audio_peaks;

pub fn inspect(app: &tauri::AppHandle, routes: &Routes, input: &Value) -> Result<Value> {
    let path = PathBuf::from(
        input["path"]
            .as_str()
            .ok_or("Select a recording.")?
            .replace('/', std::path::MAIN_SEPARATOR_STR),
    );
    let path = routes.shared_path(&path)?;
    let waveform = input["command"] == "waveform";
    if waveform && input["index"].as_u64().is_none() {
        routes.waveform_media(&path)?;
        return Ok(json!(clip_waveform(app, &path)));
    }
    let kind = routes.source(&path)?;
    if waveform
        && !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("mov"))
    {
        return Ok(json!(audio_peaks::waveform(&path)));
    }
    if !path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("mov"))
    {
        let mut choices = vec![];
        if kind == "clean" {
            if let Ok(m) = manifest(&path) {
                if let Some(raw) = source(routes, &m["recipe"]["source"]) {
                    choices.push(json!({"label":"Raw","path":raw}))
                }
            }
        } else {
            for entry in fs::read_dir(&routes.clean).map_err(err)?.flatten() {
                let p = entry.path();
                if !p.extension().is_some_and(|s| s.eq_ignore_ascii_case("wav"))
                    || routes.source(&p).is_err()
                {
                    continue;
                }
                let side = format!("{}.json", p.display());
                if let Ok(info) = fs::read(side).and_then(|bytes| {
                    serde_json::from_slice::<Value>(&bytes).map_err(std::io::Error::other)
                }) {
                    if info["recipe"]["source"]["path"] == path.to_string_lossy().as_ref()
                        && manifest(&p).is_ok()
                        && source(routes, &info["recipe"]["source"]).is_some()
                    {
                        choices.push(json!({"label":"Clean","path":p}))
                    }
                }
            }
        }
        return Ok(json!({"choices":choices}));
    }
    if kind != "clean" {
        return Err("Choose a synced result.".into());
    }
    let tracks = streams(&path)?;
    let meta = manifest(&path).ok();
    let m = meta.as_ref().unwrap_or(&Value::Null);
    if let Some(i) = input["index"].as_u64() {
        if i >= tracks.len() as u64 {
            return Err("No such microphone.".into());
        }
        let cache = runtime::base(app)?.join("audition");
        fs::create_dir_all(&cache).map_err(err)?;
        let dst = cache.join(format!("{}-{i}.wav", runtime::hash(&path)?));
        if waveform {
            return Ok(json!(audio_peaks::waveform(&dst)));
        }
        if !dst.is_file() {
            let tmp = tempfile::tempdir_in(&cache).map_err(err)?;
            let staged = tmp.path().join("mic.wav");
            let mut cmd = Command::new(runtime::ffmpeg(app)?);
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x08000000);
            }
            let result = cmd
                .args([
                    "-nostdin",
                    "-v",
                    "error",
                    "-n",
                    "-protocol_whitelist",
                    "file",
                    "-i",
                ])
                .arg(&path)
                .args(["-map", &format!("0:a:{i}"), "-c:a", "copy"])
                .arg(&staged)
                .stdin(Stdio::null())
                .output()
                .map_err(err)?;
            if !result.status.success() {
                return Err(String::from_utf8_lossy(&result.stderr).into_owned());
            }
            if let Err(e) = fs::rename(staged, &dst) {
                if !dst.is_file() {
                    return Err(err(e));
                }
            }
        }
        return Ok(json!({"path":dst}));
    }
    let mut choices = vec![];
    for (i, stream) in tracks.iter().enumerate() {
        let t = &m["recipe"]["tracks"][i];
        let label = stream["tags"]["handler_name"].as_str().unwrap_or("Mic");
        let delay = m["offsets"][i]["delay"].as_u64();
        let original = delay.and_then(|_| source(routes, &t["source"]));
        choices.push(json!({"label":format!("{} · {label}",i+1),"delay":delay,"original":original,"kind":t["kind"]}));
    }
    Ok(json!({"choices":choices,"warnings":m["warnings"]}))
}

#[derive(Clone, Eq, Hash, PartialEq)]
struct PeakKey {
    path: PathBuf,
    modified_ms: u128,
    len: u64,
}

static PEAKS: OnceLock<Mutex<HashMap<PeakKey, Vec<u8>>>> = OnceLock::new();

fn clip_waveform(app: &tauri::AppHandle, path: &Path) -> Vec<u8> {
    let wav = audio_peaks::waveform(path);
    if !wav.is_empty() {
        return wav;
    }
    let key = peak_key(path);
    if let Some(key) = key.as_ref() {
        if let Ok(guard) = PEAKS.get_or_init(|| Mutex::new(HashMap::new())).lock() {
            if let Some(found) = guard.get(key) {
                return found.clone();
            }
        }
    }
    let peaks = decode_peaks(app, path).unwrap_or_default();
    if let (Some(key), false) = (key, peaks.is_empty()) {
        if let Ok(mut guard) = PEAKS.get_or_init(|| Mutex::new(HashMap::new())).lock() {
            guard.insert(key, peaks.clone());
        }
    }
    peaks
}

fn peak_key(path: &Path) -> Option<PeakKey> {
    let meta = fs::metadata(path).ok()?;
    let modified_ms = meta
        .modified()
        .ok()?
        .duration_since(SystemTime::UNIX_EPOCH)
        .ok()?
        .as_millis();
    Some(PeakKey {
        path: path.to_path_buf(),
        modified_ms,
        len: meta.len(),
    })
}

fn decode_peaks(app: &tauri::AppHandle, path: &Path) -> Result<Vec<u8>> {
    let mut command = Command::new(runtime::ffmpeg(app)?);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let output = command
        .args(["-nostdin", "-v", "error", "-i"])
        .arg(path)
        .args(["-vn", "-ac", "1", "-ar", "8000", "-f", "f32le", "-"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(err)?;
    if !output.status.success() || output.stdout.len() % 4 != 0 {
        return Ok(vec![]);
    }
    let samples: Vec<f32> = output
        .stdout
        .chunks_exact(4)
        .map(|chunk| f32::from_le_bytes(chunk.try_into().unwrap()))
        .collect();
    Ok(audio_peaks::peaks_from_samples(&samples))
}
