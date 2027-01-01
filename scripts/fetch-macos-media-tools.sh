#!/usr/bin/env bash
# Resolve the macOS FFmpeg/FFprobe binaries Pepper bundles. Windows keeps
# resources/media-tools/ffprobe.exe and does not use this script.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
dest="$root/src-tauri/resources/darwin-media-tools"
mkdir -p "$dest"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

fetch() {
  local url="$1" out="$2"
  curl -fL --retry 3 --retry-delay 2 -o "$out" "$url"
}

# Intel: Evermeet static 7.1.1, matching the Windows FFprobe generation.
fetch "https://evermeet.cx/ffmpeg/ffprobe-7.1.1.zip" "$tmp/ffprobe-x64.zip"
fetch "https://evermeet.cx/ffmpeg/ffmpeg-7.1.1.zip" "$tmp/ffmpeg-x64.zip"
unzip -o -d "$tmp/x64-probe" "$tmp/ffprobe-x64.zip" ffprobe
unzip -o -d "$tmp/x64-ffmpeg" "$tmp/ffmpeg-x64.zip" ffmpeg
install -m 755 "$tmp/x64-probe/ffprobe" "$dest/ffprobe-darwin-x64"
install -m 755 "$tmp/x64-ffmpeg/ffmpeg" "$dest/ffmpeg-darwin-x64"

# Apple Silicon: eugeneware/ffmpeg-static b6.1.1 static builds.
fetch "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffprobe-darwin-arm64.gz" "$tmp/ffprobe-arm.gz"
fetch "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-darwin-arm64.gz" "$tmp/ffmpeg-arm.gz"
gzip -dc "$tmp/ffprobe-arm.gz" > "$dest/ffprobe-darwin-arm64"
gzip -dc "$tmp/ffmpeg-arm.gz" > "$dest/ffmpeg-darwin-arm64"
chmod 755 "$dest/ffprobe-darwin-arm64" "$dest/ffmpeg-darwin-arm64"

python3 - "$dest" <<'PY'
import hashlib, pathlib, sys
dest = pathlib.Path(sys.argv[1])
expected = {
    "ffprobe-darwin-x64": "f7928a29c68c15cad6ef95b759d40477e3c97a3e74ff8ca69412d09f5889e9f6",
    "ffmpeg-darwin-x64": "23fb76dd559e155e49b9808b86ab5117f297b76294a798e4ef6cbb12fd15a689",
    "ffprobe-darwin-arm64": "bb2db6f5d8cef919da12fbf592119a987202a8c060a886f3cab091f9cab90b64",
    "ffmpeg-darwin-arm64": "a90e3db6a3fd35f6074b013f948b1aa45b31c6375489d39e572bea3f18336584",
}
for name, digest in expected.items():
    data = (dest / name).read_bytes()
    actual = hashlib.sha256(data).hexdigest()
    if actual != digest:
        raise SystemExit(f"{name} checksum mismatch: {actual}")
    print(f"{name} {actual}")
PY
