# Bundled Resemble denoiser runtime

Pepper fetches a trimmed ONNX denoiser package at build time. The binaries are
not stored in Git.

```bash
python3 scripts/fetch-audio-runtime.py
```

On macOS, `pnpm tauri dev` and `pnpm tauri build` restore the runtime when it is
missing, the pin does not match, or the Mac Python tree still contains file
symlinks. `scripts/fetch-macos-media-tools.sh` also runs that fetch. Each
platform package is pinned by the SHA-256 of its `runtime.json`:

- `src-tauri/audio-runtime-windows-x64.sha256`
- `src-tauri/audio-runtime-macos-arm64.sha256`
- `src-tauri/audio-runtime-macos-x64.sha256`

The default package is CPU ONNX Runtime plus the float16 denoiser. Windows uses
CUDA when a CUDA ONNX Runtime provider is already available. Mac prefers
CoreML/Metal, then CPU.
