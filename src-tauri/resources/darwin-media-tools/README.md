# macOS media tools

Pepper on macOS ships static FFmpeg and FFprobe for Intel and Apple Silicon.
Windows continues to ship `resources/media-tools/ffprobe.exe` and does not
bundle these files.

These Mach-O binaries are resolved by `scripts/fetch-macos-media-tools.sh`
and verified by checksum at runtime. They are not stored in Git.
The same script also installs the bundled camera-sync helper under
`resources/camera-sync` and places FFmpeg on the helper PATH.

| File | SHA-256 |
| --- | --- |
| ffprobe-darwin-x64 | f7928a29c68c15cad6ef95b759d40477e3c97a3e74ff8ca69412d09f5889e9f6 |
| ffmpeg-darwin-x64 | 23fb76dd559e155e49b9808b86ab5117f297b76294a798e4ef6cbb12fd15a689 |
| ffprobe-darwin-arm64 | bb2db6f5d8cef919da12fbf592119a987202a8c060a886f3cab091f9cab90b64 |
| ffmpeg-darwin-arm64 | a90e3db6a3fd35f6074b013f948b1aa45b31c6375489d39e572bea3f18336584 |

Intel builds are Evermeet FFmpeg 7.1.1. Apple Silicon builds are the
eugeneware/ffmpeg-static b6.1.1 release. Both are GPL builds; keep the
existing FFmpeg license texts with any redistribution.

On Apple Silicon, ad-hoc sign the binaries before notarizing the app:

```
codesign -s - src-tauri/resources/darwin-media-tools/*
```
