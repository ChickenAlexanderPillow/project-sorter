# Pepper Audio UX trial

This private Windows build uses the adjacent Studio folder with synthetic recordings for North and South. It leaves the production installation in place. Extract the entire ZIP to a writable local directory. Keep Pepper.exe, Studio and resources together. If security software blocks the executable, stop and leave the protection enabled.

Open Pepper.exe and choose **Settings → Integrations → Audio cleanup & sync → Install**. Connect to `\\NASPLUS\Vault` for the installation and allow at least 4.5 GB of local space per copy. Cleanup needs a compatible NVIDIA GPU. The installer verifies every file before activating the local copy. Repair uses the same source. A complete portable package beside Pepper remains a fallback when the share is unavailable.

The shared package lives under `\\NASPLUS\Vault\.pepper-packages\audio` in a folder named for the SHA-256 digest of runtime.json. Each Pepper build pins its digest in `src-tauri/audio-runtime.sha256`. For updates, publish a fresh verified folder and keep old versions available to existing builds. Only the installer reads the shared package. The engine and queue stay on this PC. Audio projects can use the shared Vault via a mapped drive or UNC path. Pepper reads originals in place, creates staged work inside the client's clean audio folder, then verifies and publishes WAVs, synced MOVs and sidecars there. Local fixed drives remain supported. The destination must support byte-range locking, hard links, rename and readback. Use the same server and share name on both PCs.

Run one job at a time per clean folder. If a second editor tries to publish while it is locked, wait for the first job to finish and refresh the client before retrying. After a disconnect, reconnect the share and resume from the originating PC. Leave .audio-pending.json, .audio-archive and the media sidecars in place.

In North, open **Files → Audio**.

1. Select Guest.wav and move the pointer away. The idle sponge should disappear. Hover the row and click the sponge for Dialogue V2 at 100% wet.
2. Right-click Host.wav and choose **Dialogue V2 · 90% wet** to retain 10% of the original recording. The other lighter options retain 5% or 20%.
3. Jump between a clean recording and its original during playback. Check that playback stays at the same time and only one file is selected. The matching file has a faint highlight.
4. Ctrl-click two clean WAVs. Select **Sync** to make a take without cleaning again. For raw recordings, **Clean & sync** combines both steps.

## Verification on 21 December 2026

The native desktop trial launched and installed the engine from the Vault with AVG enabled. AVG CyberCapture showed a console for the earlier trial. Version 5.0.0-trial.3 uses a Windows GUI worker with inherited JSONL pipes. Packaging rejects console builds. FFmpeg and FFprobe run with CREATE_NO_WINDOW. The packaged worker processed synthetic recordings on the live NAS, including reuse via UNC after submission via Z:, and sync of already-cleaned recordings. Two processes on one PC tested the shared lock. An injected interruption tested recovery of a media and sidecar pair. A second physical PC and a live network outage have not been tested.


For a repeatable check, set PEPPER_AUDIO_TEST_SHARE to a disposable mapped project test directory and run the ignored Rust test mapped_nas_and_unc_publish_to_one_client. In the engine checkout, set PEPPER_AUDIO_PACKAGE to the built PepperAudio directory and run test_pepper_windowless.py with the project test suite. The test checks the PE subsystem and exchanges ready, status and shutdown messages with the actual frozen worker.
