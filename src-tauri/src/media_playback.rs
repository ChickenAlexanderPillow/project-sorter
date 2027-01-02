//! In-process media protocol for WKWebView playback.
//!
//! Tauri's asset protocol returns at most 1,024,000 bytes per range. Apple's
//! media player asks for a sample table as one bounded range and does not
//! request the missing bytes, so in-app players fail on macOS. A loopback HTTP
//! URL is also a poor fit: WKWebView can refuse `http://127.0.0.1` media, and
//! Client Files keeps the preview invisible until the video reports loaded
//! data. This protocol serves each requested range in full from the app
//! process, with no listening socket. Camera files WKWebView cannot decode
//! are transcoded to H.264/AAC before they are registered.

use std::{
    collections::HashMap,
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
};

use tauri::http::{header, Request, Response, StatusCode};

struct Registry {
    files: Mutex<HashMap<String, PathBuf>>,
    tokens: Mutex<HashMap<PathBuf, String>>,
}

static REGISTRY: OnceLock<Registry> = OnceLock::new();

fn registry() -> &'static Registry {
    REGISTRY.get_or_init(|| Registry {
        files: Mutex::new(HashMap::new()),
        tokens: Mutex::new(HashMap::new()),
    })
}

fn mime_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "avi" => "video/x-msvideo",
        "mpg" | "mpeg" => "video/mpeg",
        "wav" | "wave" => "audio/wav",
        "mp3" => "audio/mpeg",
        "m4a" | "aac" => "audio/mp4",
        "aif" | "aiff" => "audio/aiff",
        "flac" => "audio/flac",
        "ogg" | "opus" => "audio/ogg",
        "wma" => "audio/x-ms-wma",
        _ => "application/octet-stream",
    }
}

fn parse_range(header: &str, len: u64) -> Option<(u64, u64)> {
    let spec = header.trim().strip_prefix("bytes=")?;
    if spec.contains(',') {
        return None;
    }
    if let Some(suffix) = spec.strip_prefix('-') {
        let take: u64 = suffix.parse().ok()?;
        if take == 0 || len == 0 {
            return None;
        }
        let start = len.saturating_sub(take);
        return Some((start, len - 1));
    }
    let (start_text, end_text) = spec.split_once('-')?;
    let start: u64 = start_text.parse().ok()?;
    if start >= len {
        return None;
    }
    let end = if end_text.is_empty() {
        len - 1
    } else {
        end_text.parse::<u64>().ok()?.min(len - 1)
    };
    (end >= start).then_some((start, end))
}

fn cors_origin(origin: Option<&str>) -> &str {
    match origin {
        Some(value)
            if value == "tauri://localhost"
                || value == "http://tauri.localhost"
                || value == "https://tauri.localhost"
                || value == "null"
                || value.starts_with("http://localhost:")
                || value.starts_with("http://127.0.0.1:")
                || value.starts_with("peppermedia://") =>
        {
            value
        }
        _ => "*",
    }
}

fn token_from_request(request: &Request<Vec<u8>>) -> Option<String> {
    let uri = request.uri();
    let path = uri.path().trim_start_matches('/');
    let token = path.split('/').next().unwrap_or("");
    if !token.is_empty() {
        return Some(token.to_string());
    }
    uri.host()
        .filter(|host| *host != "localhost")
        .map(ToOwned::to_owned)
}

fn empty_response(status: StatusCode, origin: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin)
        .header(header::CONTENT_LENGTH, 0)
        .body(Vec::new())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

fn read_range(path: &Path, start: u64, end: u64) -> std::io::Result<Vec<u8>> {
    let mut file = File::open(path)?;
    file.seek(SeekFrom::Start(start))?;
    let nbytes = (end - start + 1) as usize;
    let mut buf = vec![0u8; nbytes];
    file.read_exact(&mut buf)?;
    Ok(buf)
}

fn serve_file(
    path: &Path,
    method: &str,
    range_header: Option<&str>,
    origin: &str,
) -> Response<Vec<u8>> {
    let Ok(file) = File::open(path) else {
        return empty_response(StatusCode::NOT_FOUND, origin);
    };
    let Ok(len) = file.metadata().map(|metadata| metadata.len()) else {
        return empty_response(StatusCode::NOT_FOUND, origin);
    };
    drop(file);
    let mime = mime_type(path);
    if let Some(range_header) = range_header {
        let Some((start, end)) = parse_range(range_header, len) else {
            return Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{len}"))
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin)
                .header(header::CONTENT_LENGTH, 0)
                .body(Vec::new())
                .unwrap_or_else(|_| Response::new(Vec::new()));
        };
        let body = if method == "HEAD" {
            Vec::new()
        } else {
            match read_range(path, start, end) {
                Ok(bytes) => bytes,
                Err(_) => return empty_response(StatusCode::NOT_FOUND, origin),
            }
        };
        let nbytes = end - start + 1;
        return Response::builder()
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_TYPE, mime)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{len}"))
            .header(header::CONTENT_LENGTH, nbytes)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin)
            .header(
                header::ACCESS_CONTROL_EXPOSE_HEADERS,
                "Content-Range, Accept-Ranges, Content-Length",
            )
            .body(body)
            .unwrap_or_else(|_| Response::new(Vec::new()));
    }
    let body = if method == "HEAD" || len == 0 {
        Vec::new()
    } else {
        match read_range(path, 0, len - 1) {
            Ok(bytes) => bytes,
            Err(_) => return empty_response(StatusCode::NOT_FOUND, origin),
        }
    };
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, len)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin)
        .header(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            "Content-Range, Accept-Ranges, Content-Length",
        )
        .body(body)
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

/// Answers a `peppermedia://localhost/<token>` request from the registered file.
pub fn protocol_response(request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let origin = cors_origin(
        request
            .headers()
            .get(header::ORIGIN)
            .and_then(|value| value.to_str().ok()),
    );
    if request.method() == tauri::http::Method::OPTIONS {
        return Response::builder()
            .status(StatusCode::NO_CONTENT)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin)
            .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
            .header(
                header::ACCESS_CONTROL_ALLOW_HEADERS,
                "Range, Origin, Content-Type",
            )
            .header(header::ACCESS_CONTROL_MAX_AGE, 600)
            .header(header::CONTENT_LENGTH, 0)
            .body(Vec::new())
            .unwrap_or_else(|_| Response::new(Vec::new()));
    }
    if request.method() != tauri::http::Method::GET && request.method() != tauri::http::Method::HEAD {
        return empty_response(StatusCode::METHOD_NOT_ALLOWED, origin);
    }
    let Some(token) = token_from_request(&request) else {
        return empty_response(StatusCode::NOT_FOUND, origin);
    };
    let path = registry()
        .files
        .lock()
        .ok()
        .and_then(|guard| guard.get(&token).cloned());
    let Some(path) = path else {
        return empty_response(StatusCode::NOT_FOUND, origin);
    };
    let range = request
        .headers()
        .get(header::RANGE)
        .and_then(|value| value.to_str().ok());
    serve_file(&path, request.method().as_str(), range, origin)
}

fn playback_href(token: &str, path: &Path) -> String {
    let ext = path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("bin")
        .to_ascii_lowercase();
    // AVFoundation uses the URL suffix when a custom-scheme response is typed.
    format!("peppermedia://localhost/{token}/media.{ext}")
}

/// Registers a prepared file and returns the custom-protocol URL WKWebView can play.
pub fn playback_url(path: &Path) -> Result<String, String> {
    let canonical = path.canonicalize().map_err(|error| error.to_string())?;
    let registry = registry();
    let mut tokens = registry
        .tokens
        .lock()
        .map_err(|_| "Media registry lock failed.".to_string())?;
    if let Some(token) = tokens.get(&canonical) {
        return Ok(playback_href(token, &canonical));
    }
    let token = uuid::Uuid::new_v4().simple().to_string();
    registry
        .files
        .lock()
        .map_err(|_| "Media registry lock failed.".to_string())?
        .insert(token.clone(), canonical.clone());
    tokens.insert(canonical.clone(), token.clone());
    Ok(playback_href(&token, &canonical))
}

fn codec_name(value: &str) -> String {
    value.trim().to_ascii_lowercase()
}

/// WKWebView's HTML video element decodes a smaller set than QuickTime or WebView2.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn webkit_can_play_video(
    extension: &str,
    video_codec: Option<&str>,
    audio_codec: Option<&str>,
) -> bool {
    let extension = extension.trim_start_matches('.').to_ascii_lowercase();
    if !matches!(extension.as_str(), "mp4" | "m4v" | "mov" | "webm") {
        return false;
    }
    let Some(video_codec) = video_codec.map(codec_name) else {
        return false;
    };
    let video_ok = match extension.as_str() {
        "webm" => matches!(video_codec.as_str(), "vp8" | "vp9" | "av1"),
        _ => matches!(
            video_codec.as_str(),
            "h264" | "avc1" | "hevc" | "h265" | "vp9" | "av1"
        ),
    };
    if !video_ok {
        return false;
    }
    match audio_codec.map(codec_name) {
        None => true,
        Some(audio) if audio.is_empty() => true,
        Some(audio) => match extension.as_str() {
            "webm" => matches!(audio.as_str(), "opus" | "vorbis"),
            _ => matches!(audio.as_str(), "aac" | "mp3" | "mp4a"),
        },
    }
}

fn which_tool(name: &str) -> Option<PathBuf> {
    std::env::var_os("PATH").and_then(|paths| {
        std::env::split_paths(&paths)
            .map(|dir| dir.join(name))
            .find(|path| path.is_file())
    })
}

#[cfg(target_os = "macos")]
fn preview_ffprobe() -> Result<PathBuf, String> {
    crate::media_tools::bundled_ffprobe()
        .or_else(|_| which_tool("ffprobe").ok_or_else(|| "FFprobe is unavailable.".to_string()))
}

fn preview_ffmpeg() -> Result<PathBuf, String> {
    crate::media_tools::bundled_ffmpeg()
        .or_else(|_| which_tool("ffmpeg").ok_or_else(|| "FFmpeg is unavailable.".to_string()))
}

fn jpeg_poster_frame(ffmpeg: &Path, source: &Path, seek: &str) -> Result<Vec<u8>, String> {
    let output = std::process::Command::new(ffmpeg)
        .args([
            "-nostdin",
            "-hide_banner",
            "-v",
            "error",
            "-ss",
            seek,
            "-i",
        ])
        .arg(source)
        .args([
            "-frames:v",
            "1",
            "-vf",
            "scale=min(640\\,iw):-2",
            "-f",
            "image2pipe",
            "-vcodec",
            "mjpeg",
            "-",
        ])
        .stdin(std::process::Stdio::null())
        .output()
        .map_err(|error| error.to_string())?;
    if !output.status.success() || output.stdout.len() < 32 || output.stdout[0..2] != [0xFF, 0xD8] {
        return Err("Could not extract a preview frame.".into());
    }
    Ok(output.stdout)
}

/// Decode one JPEG frame for the preview poster. Canvas capture is unreliable
/// in WKWebView: custom-scheme video taints the canvas, and WebKit may not
/// encode WebP.
pub fn preview_poster_jpeg(path: &Path) -> Result<Vec<u8>, String> {
    let ffmpeg = preview_ffmpeg()?;
    jpeg_poster_frame(&ffmpeg, path, "0.1").or_else(|_| jpeg_poster_frame(&ffmpeg, path, "0"))
}

pub fn preview_poster_data_url(path: &Path) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let jpeg = preview_poster_jpeg(path)?;
    Ok(format!("data:image/jpeg;base64,{}", STANDARD.encode(jpeg)))
}

#[cfg(target_os = "macos")]
struct PreviewProbe {
    video: Option<String>,
    audio: Option<String>,
    width: u32,
    height: u32,
    pix_fmt: Option<String>,
}

#[cfg(target_os = "macos")]
fn probe_preview(path: &Path) -> Result<PreviewProbe, String> {
    let output = std::process::Command::new(preview_ffprobe()?)
        .args([
            "-v",
            "error",
            "-show_entries",
            "stream=codec_type,codec_name,width,height,pix_fmt",
            "-of",
            "json",
        ])
        .arg(path)
        .stdin(std::process::Stdio::null())
        .output()
        .map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err("FFprobe could not read this recording.".into());
    }
    let json: serde_json::Value =
        serde_json::from_slice(&output.stdout).map_err(|error| error.to_string())?;
    let mut probe = PreviewProbe {
        video: None,
        audio: None,
        width: 0,
        height: 0,
        pix_fmt: None,
    };
    if let Some(streams) = json.get("streams").and_then(|value| value.as_array()) {
        for stream in streams {
            let kind = stream.get("codec_type").and_then(|value| value.as_str());
            let codec = stream
                .get("codec_name")
                .and_then(|value| value.as_str())
                .map(ToOwned::to_owned);
            match kind {
                Some("video") if probe.video.is_none() => {
                    probe.video = codec;
                    probe.width = stream.get("width").and_then(|value| value.as_u64()).unwrap_or(0) as u32;
                    probe.height = stream.get("height").and_then(|value| value.as_u64()).unwrap_or(0) as u32;
                    probe.pix_fmt = stream
                        .get("pix_fmt")
                        .and_then(|value| value.as_str())
                        .map(ToOwned::to_owned);
                }
                Some("audio") if probe.audio.is_none() => probe.audio = codec,
                _ => {}
            }
        }
    }
    Ok(probe)
}

/// WKWebView can decode HEVC, but 4K 10-bit camera files still stall a two-up preview.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn preview_needs_proxy(
    extension: &str,
    video_codec: Option<&str>,
    audio_codec: Option<&str>,
    width: u32,
    height: u32,
    pix_fmt: Option<&str>,
) -> bool {
    if !webkit_can_play_video(extension, video_codec, audio_codec) {
        return true;
    }
    if width > 1920 || height > 1920 {
        return true;
    }
    pix_fmt
        .map(|value| value.to_ascii_lowercase().contains("10"))
        .unwrap_or(false)
}

#[cfg(target_os = "macos")]
fn preview_cache_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?
        .join("mac-video-preview");
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir)
}

#[cfg(target_os = "macos")]
fn preview_cache_key(path: &Path) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    let metadata = std::fs::metadata(path).map_err(|error| error.to_string())?;
    let modified = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let mut hasher = Sha256::new();
    hasher.update(path.to_string_lossy().as_bytes());
    hasher.update(metadata.len().to_le_bytes());
    hasher.update(modified.to_le_bytes());
    Ok(format!("{:x}", hasher.finalize()))
}

#[cfg(target_os = "macos")]
fn transcode_preview(source: &Path, destination: &Path) -> Result<(), String> {
    let tmp = destination.with_file_name(format!(
        "{}.{}.tmp.mp4",
        destination
            .file_stem()
            .and_then(|stem| stem.to_str())
            .unwrap_or("preview"),
        uuid::Uuid::new_v4().simple()
    ));
    let status = std::process::Command::new(preview_ffmpeg()?)
        .args(["-nostdin", "-hide_banner", "-v", "error", "-y", "-i"])
        .arg(source)
        .args([
            "-map",
            "0:v:0",
            "-map",
            "0:a:0?",
            "-vf",
            "scale=1280:1280:force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "22",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-ac",
            "2",
            "-movflags",
            "+faststart",
        ])
        .arg(&tmp)
        .stdin(std::process::Stdio::null())
        .status()
        .map_err(|error| error.to_string())?;
    if !status.success() {
        let _ = std::fs::remove_file(&tmp);
        return Err("Could not make a Mac preview copy of this recording.".into());
    }
    std::fs::rename(&tmp, destination).map_err(|error| error.to_string())?;
    Ok(())
}

/// Returns a WKWebView-playable file for Mac video preview.
#[cfg(target_os = "macos")]
pub fn macos_preview_path(app: &tauri::AppHandle, path: &Path) -> Result<PathBuf, String> {
    let extension = path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let probe = probe_preview(path)?;
    if !preview_needs_proxy(
        &extension,
        probe.video.as_deref(),
        probe.audio.as_deref(),
        probe.width,
        probe.height,
        probe.pix_fmt.as_deref(),
    ) {
        return Ok(path.to_path_buf());
    }
    let destination = preview_cache_dir(app)?.join(format!("{}.mp4", preview_cache_key(path)?));
    if preview_cache_ready(&destination) {
        return Ok(destination);
    }
    static TRANSCODE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = TRANSCODE_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if preview_cache_ready(&destination) {
        return Ok(destination);
    }
    if destination.is_file() {
        let _ = std::fs::remove_file(&destination);
    }
    transcode_preview(path, &destination)?;
    Ok(destination)
}

#[cfg(target_os = "macos")]
fn preview_cache_ready(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    let Ok(probe) = probe_preview(path) else {
        return false;
    };
    if probe.video.is_none() || probe.width == 0 || probe.height == 0 {
        return false;
    }
    std::process::Command::new(preview_ffmpeg().unwrap_or_else(|_| PathBuf::from("ffmpeg")))
        .args(["-nostdin", "-v", "error", "-i"])
        .arg(path)
        .args(["-t", "0.2", "-f", "null", "-"])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|status| status.success())
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(url: &str, method: &str, extra: &[(&str, &str)]) -> Request<Vec<u8>> {
        let mut builder = Request::builder().method(method).uri(url);
        for (name, value) in extra {
            builder = builder.header(*name, *value);
        }
        builder.body(Vec::new()).unwrap()
    }

    #[test]
    fn parse_range_keeps_a_bounded_table_larger_than_the_asset_protocol_cap() {
        assert_eq!(
            parse_range("bytes=16749-1399148", 4_000_000),
            Some((16749, 1399148))
        );
        assert_eq!(parse_range("bytes=10-", 100), Some((10, 99)));
        assert_eq!(parse_range("bytes=-20", 100), Some((80, 99)));
        assert_eq!(parse_range("bytes=200-300", 100), None);
    }

    #[test]
    fn protocol_returns_a_range_longer_than_one_megabyte() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("long-table.mp4");
        let bytes: Vec<u8> = (0..1_500_000).map(|index| (index % 251) as u8).collect();
        std::fs::write(&path, &bytes).unwrap();
        let url = playback_url(&path).unwrap();
        assert!(url.starts_with("peppermedia://localhost/"), "{url}");
        assert!(url.ends_with("/media.mp4"), "{url}");
        let response = protocol_response(request(&url, "GET", &[("Range", "bytes=100-1400100")]));
        assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(
            response.headers().get(header::CONTENT_RANGE).unwrap(),
            "bytes 100-1400100/1500000"
        );
        assert_eq!(response.body().len(), 1_400_001);
        assert_eq!(response.body(), &bytes[100..1_400_101]);
    }

    #[test]
    fn unknown_tokens_are_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("clip.wav");
        std::fs::write(&path, b"RIFF").unwrap();
        let _ = playback_url(&path).unwrap();
        let response = protocol_response(request(
            "peppermedia://localhost/not-a-registered-token",
            "GET",
            &[],
        ));
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[test]
    fn cors_preflight_allows_range_requests_from_the_dev_origin() {
        let response = protocol_response(request(
            "peppermedia://localhost/any-token/media.mp4",
            "OPTIONS",
            &[("Origin", "http://localhost:1420")],
        ));
        assert_eq!(response.status(), StatusCode::NO_CONTENT);
        assert_eq!(
            response
                .headers()
                .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                .unwrap(),
            "http://localhost:1420"
        );
        assert!(response
            .headers()
            .get(header::ACCESS_CONTROL_ALLOW_HEADERS)
            .unwrap()
            .to_str()
            .unwrap()
            .contains("Range"));
    }

    #[test]
    fn playback_url_keeps_the_container_suffix() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("camera.mov");
        std::fs::write(&path, b"moov").unwrap();
        let url = playback_url(&path).unwrap();
        assert!(url.ends_with("/media.mov"), "{url}");
        let response = protocol_response(request(&url, "GET", &[]));
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers().get(header::CONTENT_TYPE).unwrap(),
            "video/quicktime"
        );
    }

    #[test]
    fn wkwebview_rejects_camera_codecs_that_quicktime_can_play() {
        assert!(webkit_can_play_video("mp4", Some("h264"), Some("aac")));
        assert!(webkit_can_play_video("mov", Some("hevc"), Some("aac")));
        assert!(!preview_needs_proxy("mov", Some("h264"), Some("aac"), 1280, 720, Some("yuv420p")));
        assert!(preview_needs_proxy("mov", Some("hevc"), Some("aac"), 3840, 2160, Some("yuv420p10le")));
        assert!(preview_needs_proxy("mov", Some("prores"), Some("pcm_s16le"), 1920, 1080, Some("yuv422p10le")));
        assert!(!webkit_can_play_video("mov", Some("prores"), Some("pcm_s16le")));
        assert!(!webkit_can_play_video("mov", Some("h264"), Some("pcm_s24le")));
        assert!(!webkit_can_play_video("mxf", Some("h264"), Some("aac")));
        assert!(!webkit_can_play_video("mkv", Some("h264"), Some("aac")));
    }

    #[test]
    fn preview_poster_is_a_jpeg_data_url() {
        let fixture = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/recording.mp4");
        if !fixture.is_file() {
            return;
        }
        let url = preview_poster_data_url(&fixture).expect("poster");
        assert!(url.starts_with("data:image/jpeg;base64,"), "{url}");
        assert!(url.len() > 64, "{url}");
    }
}
