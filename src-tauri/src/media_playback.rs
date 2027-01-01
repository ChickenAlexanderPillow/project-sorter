//! In-process media protocol for WKWebView playback.
//!
//! Tauri's asset protocol returns at most 1,024,000 bytes per range. Apple's
//! media player asks for a sample table as one bounded range and does not
//! request the missing bytes, so in-app players fail on macOS. A loopback HTTP
//! URL is also a poor fit: WKWebView can refuse `http://127.0.0.1` media, and
//! Client Files keeps the preview invisible until the video reports loaded
//! data. This protocol serves each requested range in full from the app
//! process, with no listening socket.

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

/// Registers a prepared file and returns the custom-protocol URL WKWebView can play.
pub fn playback_url(path: &Path) -> Result<String, String> {
    let canonical = path.canonicalize().map_err(|error| error.to_string())?;
    let registry = registry();
    let mut tokens = registry
        .tokens
        .lock()
        .map_err(|_| "Media registry lock failed.".to_string())?;
    if let Some(token) = tokens.get(&canonical) {
        return Ok(format!("peppermedia://localhost/{token}"));
    }
    let token = uuid::Uuid::new_v4().simple().to_string();
    registry
        .files
        .lock()
        .map_err(|_| "Media registry lock failed.".to_string())?
        .insert(token.clone(), canonical.clone());
    tokens.insert(canonical, token.clone());
    Ok(format!("peppermedia://localhost/{token}"))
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
            "peppermedia://localhost/any-token",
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
}
