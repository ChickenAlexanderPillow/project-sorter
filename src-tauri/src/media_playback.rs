//! Loopback HTTP media server for WKWebView playback.
//!
//! Tauri's asset protocol returns at most 1,024,000 bytes per range. Apple's
//! media player asks for a sample table as one bounded range and does not
//! request the missing bytes, so in-app players fail on macOS. This server
//! returns the requested range in full.

use std::{
    collections::HashMap,
    fs::File,
    io::{Read, Seek, SeekFrom, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    thread,
    time::Duration,
};

const COPY_BUF: usize = 64 * 1024;

struct MediaServer {
    port: u16,
    files: Mutex<HashMap<String, PathBuf>>,
    tokens: Mutex<HashMap<PathBuf, String>>,
}

static SERVER: OnceLock<Result<MediaServer, String>> = OnceLock::new();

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

fn header_value<'a>(headers: &'a str, name: &str) -> Option<&'a str> {
    headers.lines().skip(1).find_map(|line| {
        let (key, value) = line.split_once(':')?;
        key.eq_ignore_ascii_case(name).then_some(value.trim())
    })
}

fn cors_origin(origin: Option<&str>) -> &str {
    match origin {
        Some(value)
            if value == "tauri://localhost"
                || value == "http://tauri.localhost"
                || value == "https://tauri.localhost"
                || value == "null"
                || value.starts_with("http://localhost:")
                || value.starts_with("http://127.0.0.1:") =>
        {
            value
        }
        _ => "*",
    }
}

fn write_status(stream: &mut TcpStream, status: &str, origin: &str) -> std::io::Result<()> {
    write!(
        stream,
        "HTTP/1.1 {status}\r\nAccess-Control-Allow-Origin: {origin}\r\nAccess-Control-Allow-Headers: Range, Origin, Content-Type\r\nAccess-Control-Expose-Headers: Content-Range, Accept-Ranges, Content-Length\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    )
}

fn copy_range(file: &mut File, stream: &mut TcpStream, start: u64, end: u64) -> std::io::Result<()> {
    file.seek(SeekFrom::Start(start))?;
    let mut remaining = end - start + 1;
    let mut buf = [0u8; COPY_BUF];
    while remaining > 0 {
        let want = remaining.min(COPY_BUF as u64) as usize;
        let read = file.read(&mut buf[..want])?;
        if read == 0 {
            break;
        }
        stream.write_all(&buf[..read])?;
        remaining -= read as u64;
    }
    Ok(())
}

fn serve_file(
    stream: &mut TcpStream,
    path: &Path,
    method: &str,
    range_header: Option<&str>,
    origin: &str,
) -> std::io::Result<()> {
    let mut file = File::open(path)?;
    let len = file.metadata()?.len();
    let mime = mime_type(path);
    if let Some(range_header) = range_header {
        let Some((start, end)) = parse_range(range_header, len) else {
            write!(
                stream,
                "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{len}\r\nAccess-Control-Allow-Origin: {origin}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            )?;
            return Ok(());
        };
        let nbytes = end - start + 1;
        write!(
            stream,
            "HTTP/1.1 206 Partial Content\r\nContent-Type: {mime}\r\nAccept-Ranges: bytes\r\nContent-Range: bytes {start}-{end}/{len}\r\nContent-Length: {nbytes}\r\nAccess-Control-Allow-Origin: {origin}\r\nAccess-Control-Expose-Headers: Content-Range, Accept-Ranges, Content-Length\r\nConnection: close\r\n\r\n"
        )?;
        if method != "HEAD" {
            copy_range(&mut file, stream, start, end)?;
        }
        return Ok(());
    }
    write!(
        stream,
        "HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\nAccept-Ranges: bytes\r\nContent-Length: {len}\r\nAccess-Control-Allow-Origin: {origin}\r\nAccess-Control-Expose-Headers: Content-Range, Accept-Ranges, Content-Length\r\nConnection: close\r\n\r\n"
    )?;
    if method != "HEAD" {
        if len > 0 {
            copy_range(&mut file, stream, 0, len - 1)?;
        }
    }
    Ok(())
}

fn handle_connection(mut stream: TcpStream, files: &Mutex<HashMap<String, PathBuf>>) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(60)));
    let mut buf = vec![0u8; 16 * 1024];
    let mut filled = 0;
    loop {
        match stream.read(&mut buf[filled..]) {
            Ok(0) => return,
            Ok(n) => {
                filled += n;
                if buf[..filled].windows(4).any(|window| window == b"\r\n\r\n") {
                    break;
                }
                if filled == buf.len() {
                    let _ = write_status(&mut stream, "431 Request Header Fields Too Large", "*");
                    return;
                }
            }
            Err(_) => return,
        }
    }
    let request = String::from_utf8_lossy(&buf[..filled]);
    let origin = cors_origin(header_value(&request, "Origin"));
    let mut lines = request.lines();
    let Some(start_line) = lines.next() else {
        return;
    };
    let mut parts = start_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");
    if method == "OPTIONS" {
        let _ = write!(
            stream,
            "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: {origin}\r\nAccess-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: Range, Origin, Content-Type\r\nAccess-Control-Max-Age: 600\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        );
        return;
    }
    if method != "GET" && method != "HEAD" {
        let _ = write_status(&mut stream, "405 Method Not Allowed", origin);
        return;
    }
    let token = target.trim_start_matches('/').split('/').next().unwrap_or("");
    let path = files.lock().ok().and_then(|guard| guard.get(token).cloned());
    let Some(path) = path else {
        let _ = write_status(&mut stream, "404 Not Found", origin);
        return;
    };
    if serve_file(
        &mut stream,
        &path,
        method,
        header_value(&request, "Range"),
        origin,
    )
    .is_err()
    {
        let _ = write_status(&mut stream, "404 Not Found", origin);
    }
}

fn start_server() -> Result<MediaServer, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|error| format!("Could not start the media server: {error}"))?;
    let port = listener
        .local_addr()
        .map_err(|error| format!("Could not start the media server: {error}"))?
        .port();
    thread::Builder::new()
        .name("pepper-media".into())
        .spawn(move || {
            for incoming in listener.incoming() {
                let Ok(stream) = incoming else {
                    continue;
                };
                thread::spawn(move || {
                    // The accept loop can run before OnceLock stores the server.
                    for _ in 0..50 {
                        if let Some(Ok(server)) = SERVER.get() {
                            handle_connection(stream, &server.files);
                            return;
                        }
                        thread::sleep(Duration::from_millis(1));
                    }
                });
            }
        })
        .map_err(|error| format!("Could not start the media server: {error}"))?;
    Ok(MediaServer {
        port,
        files: Mutex::new(HashMap::new()),
        tokens: Mutex::new(HashMap::new()),
    })
}

fn server() -> Result<&'static MediaServer, String> {
    SERVER
        .get_or_init(start_server)
        .as_ref()
        .map_err(Clone::clone)
}

/// Registers a prepared file and returns the loopback URL WKWebView can play.
pub fn playback_url(path: &Path) -> Result<String, String> {
    let server = server()?;
    let canonical = path.canonicalize().map_err(|error| error.to_string())?;
    let mut tokens = server
        .tokens
        .lock()
        .map_err(|_| "Media server lock failed.".to_string())?;
    if let Some(token) = tokens.get(&canonical) {
        return Ok(format!("http://127.0.0.1:{}/{token}", server.port));
    }
    let token = uuid::Uuid::new_v4().simple().to_string();
    server
        .files
        .lock()
        .map_err(|_| "Media server lock failed.".to_string())?
        .insert(token.clone(), canonical.clone());
    tokens.insert(canonical, token.clone());
    Ok(format!("http://127.0.0.1:{}/{token}", server.port))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    fn request(url: &str, extra: &str) -> Vec<u8> {
        let without = url.strip_prefix("http://").unwrap();
        let (host, path) = without.split_once('/').unwrap();
        let mut stream = TcpStream::connect(host).unwrap();
        write!(
            stream,
            "GET /{path} HTTP/1.1\r\nHost: {host}\r\n{extra}Connection: close\r\n\r\n"
        )
        .unwrap();
        let mut body = Vec::new();
        stream.read_to_end(&mut body).unwrap();
        body
    }

    fn split_response(response: &[u8]) -> (&str, &[u8]) {
        let split = response
            .windows(4)
            .position(|window| window == b"\r\n\r\n")
            .unwrap();
        (
            std::str::from_utf8(&response[..split]).unwrap(),
            &response[split + 4..],
        )
    }

    #[test]
    fn parse_range_keeps_a_bounded_table_larger_than_the_asset_protocol_cap() {
        assert_eq!(parse_range("bytes=16749-1399148", 4_000_000), Some((16749, 1399148)));
        assert_eq!(parse_range("bytes=10-", 100), Some((10, 99)));
        assert_eq!(parse_range("bytes=-20", 100), Some((80, 99)));
        assert_eq!(parse_range("bytes=200-300", 100), None);
    }

    #[test]
    fn loopback_server_returns_a_range_longer_than_one_megabyte() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("long-table.mp4");
        let bytes: Vec<u8> = (0..1_500_000).map(|index| (index % 251) as u8).collect();
        std::fs::write(&path, &bytes).unwrap();
        let url = playback_url(&path).unwrap();
        let response = request(&url, "Range: bytes=100-1400100\r\n");
        let (headers, body) = split_response(&response);
        assert!(headers.starts_with("HTTP/1.1 206"), "{headers}");
        assert!(headers.contains("Content-Range: bytes 100-1400100/1500000"));
        assert_eq!(body.len(), 1_400_001);
        assert_eq!(body, &bytes[100..1_400_101]);
    }

    #[test]
    fn unknown_tokens_are_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("clip.wav");
        std::fs::write(&path, b"RIFF").unwrap();
        let url = playback_url(&path).unwrap();
        let missing = url.rsplit_once('/').unwrap().0.to_string() + "/not-a-registered-token";
        let response = request(&missing, "");
        let (headers, _) = split_response(&response);
        assert!(headers.starts_with("HTTP/1.1 404"), "{headers}");
    }
}
