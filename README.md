# Project Sorter

Cross-platform Tauri desktop utility to sort dropped media into client folders on a NAS. Works offline and runs fully on-device.

## Run in development

```bash
npm run tauri -- dev
```

## Features
- Pick a Project Root and scan one level deep for client folders
- Add Client (creates template) and Fix Client (creates missing folders only)
- Client modes: `EXHIBITOR`, `PRODUCT`, `HUDDLE`, `MARIYAMEETS`, `SOCIAL`, or a custom mode
- Sort Mode: drag files/folders onto a client row, choose media destinations, then confirm copying; source files stay in place
- Advanced mode take-home drive: make a verified full-client copy, incrementally update it, review changes on return, merge home edits onto the NAS, and browse/restore replaced files from a hidden per-client archive
- Collision-safe naming (`__2`, `__3`, etc.)
- Media-aware copy destinations based on file type and client configuration
- CSV logging per project under `_logs/` + Undo last batch (session)
- Advanced mode is available from the `...` menu. Enter password `fidelio` to enable per-client manual published overrides. Overrides are saved in Pepper's local configuration and can be cleared from the same row.
- New Project creates the next numbered folder in the Production directory. The selectable show list is stored locally at `%APPDATA%\com.project.sorter\project-shows.json`; edit its `shows` array and restart Pepper to add choices.

## Template
Created under each client folder:
- `01_MEDIA/010_VIDEO_PROXY/`
- `01_MEDIA/020_VIDEO_RAW/`
- `01_MEDIA/030_AUDIO_CLEAN/`
- `01_MEDIA/040_AUDIO_RAW/`
- `01_MEDIA/050_STILLS/`
- `01_MEDIA/060_MUSIC/`
- `01_MEDIA/070_GRAPHICS/`
- `01_MEDIA/080_MISCELLANEOUS/`
- Existing clients are not flagged as incomplete if they predate `070_GRAPHICS` or `080_MISCELLANEOUS`; new clients still get both folders.
- `02_EDIT/`
  - `EXHIBITOR`, `PRODUCT`, and physical `HUDDLE` clients copy the standard Premiere template from the templates folder
  - video-call `HUDDLE` clients copy the video-call Premiere template from the templates folder
  - When no templates folder is saved, Windows uses `Z:\The Huddle\Templates\Copied_Huddle Master Template 2026_4K_2\Huddle Master Template 2026_4K_2.prproj` and `Z:\The Huddle\Templates\Copied_Huddle Master Template Scenes Switching 2026 4K_1\Huddle Master Template Scenes Switching 2026 4K_1.prproj`
  - When no templates folder is saved on macOS, Pepper uses the matching files under `/Volumes/The Huddle/Templates`
  - `PEPPER_TEMPLATE_STANDARD` and `PEPPER_TEMPLATE_VIDEO_CALL` replace those default template files for another site
  - Workspace settings → Templates can point Pepper at another folder and upload `.prproj` files into that folder
  - `MARIYAMEETS`, `SOCIAL`, and custom modes do not include a Premiere project
  - renames it to the client name, for example `DIGITAIN.prproj`
- `03_EXPORTS/`
- `03_EXPORTS/APPROVAL/`
- `04_FINAL/`
- `Changelog.txt` is never deleted if present

## Site paths

Pepper keeps the current Huddle NAS layout unless an environment variable replaces it:

- `PEPPER_WORKSPACE_ROOT` defaults to `Z:\The Huddle\Production` on Windows and `/Volumes/The Huddle/Production` on macOS
- `PEPPER_TEMPLATE_STANDARD` defaults to the standard Huddle Premiere template
- `PEPPER_TEMPLATE_VIDEO_CALL` defaults to the video-call Huddle Premiere template
- `PEPPER_AUDIO_PACKAGE_SHARE` defaults to `\\NASPLUS\Vault\.pepper-packages\audio` on Windows and the mounted Mac package shares on macOS

Empty values keep the Huddle preset. Workspace resource mappings still override the template files on a given computer.

## Development

Prerequisites:
- Rust toolchain
- Tauri v2 prerequisites for your OS

Install deps:

```bash
pnpm install
```

Run dev:

```bash
pnpm tauri dev
```

## Build / Package

```bash
pnpm tauri build
```

The app icon source is `public/Polished Chili Pepper App Icon.png`, configured in
`scripts/app-icon.json`. With Python and Pillow installed, run `npm run icons`
to regenerate the native icons, favicon, and platform exports. Release builds
use the same generator.

## GitHub Releases and automatic updates

Pepper checks the latest GitHub Release at startup. Every push to `main` publishes a signed Pepper build automatically. The workflow uses the major/minor version from `src-tauri/tauri.conf.json` and GitHub's run number as the patch version. For example, a commit may become `0.1.4`, then the next commit `0.1.5`.

Your normal release flow is:

1. Make your changes.
2. Commit them in VS Code Source Control.
3. Click **Sync Changes**.

The workflow builds the signed Windows installer and creates a matching GitHub Release for that commit. To move to a new minor version, change the major/minor values in `src-tauri/tauri.conf.json`; the workflow supplies the patch number automatically.

The GitHub Actions workflow in `.github/workflows/publish.yml` builds the signed Windows installer and publishes the updater artifacts to the release. Add these repository Actions secrets before the first release:

- `TAURI_SIGNING_PRIVATE_KEY`: contents of the private key stored outside this repository
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: password for that key

The public key is embedded in `src-tauri/tauri.conf.json`; never commit the private key.

Pepper displays update download progress and signature verification in the app. **Update and restart** downloads the signed release and applies it silently in the background; Pepper closes briefly and reopens without an installer window. Windows releases use NSIS with `currentUser` installation and `quiet` updater mode so subsequent updates do not require administrator permission. Keep the release workflow and bundle target on NSIS: a quiet MSI update cannot request permission to replace a machine-wide installation. Update installation is disabled while another Pepper operation is running.

Existing MSI installations need a one-time migration: close Pepper, run the new NSIS `-setup.exe`, and allow removal of the old MSI installation (Windows may request administrator approval). Install for the current user. Subsequent updates run through Pepper without the Windows installer UI. Do not use the old MSI updater to perform this migration silently: the old machine-wide product must be removed successfully before relying on per-user updates. Pepper's app data remains under the same `com.project.sorter` identifier.

Development mode shows a simulated update dialog on startup. **Check for updates** reopens it; the preview runs through download, verification, and completion without installing or restarting the app.

The Windows build outputs an NSIS installer. A macOS build uses `src-tauri/tauri.macos.conf.json` and produces an `.app` and `.dmg`. Before a Mac package or `tauri dev` on macOS, fetch the bundled media tools. The same script silently installs the camera-sync helper Pepper uses:

```bash
scripts/fetch-macos-media-tools.sh
```

macOS microphone sync uses the bundled Python worker. Camera sync uses the helper installed by that script. Cleanup uses the bundled Resemble denoiser. The denoiser binaries stay out of Git and are pinned by `runtime.json` SHA-256. On macOS, `pnpm tauri dev` and `pnpm tauri build` restore that runtime when `runtime.json` is missing, does not match the pin, or the Mac Python tree still contains file symlinks. Windows setup copies the same trimmed package; the 4.4 GB NAS CUDA tree is no longer the default install. Distribution still needs an Apple Developer ID, code signing, and notarization; this repository does not contain those credentials.

Windows packaging still needs the audio runtime fetch before `tauri build` or `cargo test`. Mac `cargo test` also needs the runtime present:

```bash
python3 scripts/fetch-audio-runtime.py
```

The build outputs native installers/bundles for Windows/macOS (no external runtime required).

## Tests

Rust unit tests (path mapping, collision naming):

```bash
cd src-tauri
cargo test
```

## Notes
- Scanning only checks one level deep under the Project Root.
- Dragging folders is supported; files are flattened into the destination.
- Undo is best-effort for the last batch in the current session.
- Take-home packages are tracked by a manifest on the portable drive and in the client. Returning merges new and changed files; NAS-only files are retained and files deleted from the drive are not deleted from the NAS. Replaced NAS files remain in the hidden `.pepper-takehome/archive/` folder.
- Premiere projects may need media relinking when opened from a different drive because Pepper preserves the client folder structure but does not rewrite Premiere project paths.
