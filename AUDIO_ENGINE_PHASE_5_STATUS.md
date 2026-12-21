# Phase 5 — Manual audio cleanup and sync in Pepper

21 December 2026 · Local Windows trial · Review requested

**Ready for local editor testing.** Both full interviews matched approved Dialogue V2 byte for byte. This is a private trial on one RTX 4060 Ti 8 GB PC. Phase 4 WPF integration remains deferred. Stop here before Phase 6. There is no automatic intake from import, Organise, a folder, or the timeline. No production installation, public package, commit or push.

## Try it

- [Open the extracted trial](C:/Temp/Pepper5-d71b/extracted/Pepper.exe) or use the running **Pepper Audio Trial** window with the **Audio trial** label. This account already has the component and a disposable workspace at `C:\Temp\Pepper5-d71b\Studio\1_Audio trial`. The normal development build has its own configuration.
- For a different test PC use the [complete ZIP](C:/Temp/Pepper5-d71b/Pepper-Audio-Trial.zip) and [included checklist](docs/audio-phase-5/CHECKLIST.md). Extract to a short, writable local NTFS path. Allow about 20 GB for archive, extraction, two component copies and scratch files. Keep `Pepper.exe`, `resources`, `Studio` and `PepperAudio` together. The ZIP contains synthetic fixtures only. The trial defaults to the adjacent Studio on first use and remembers this choice.
- Open **North → Files → Audio** in the client editing area. Select raw recordings and click **Clean audio**. First use offers **Set up**. Settings → General → Application also offers setup and maintenance. Preview, review the destination and decisions, then explicitly start. A first worker start can take around half a minute here. Use the title-bar waveform for job history, mode, pause/resume, cancellation, file retry, sync retry or explicit resume after interruption.
- **Clean only** treats recordings independently. Dialogue V2 is explicit in Pepper. Reference and Dialogue V1 remain selectable. **Sync only** accepts a selection of raw or cleaned microphones without an inference profile. **Clean and sync** resolves each verified existing WAV, renders missing work and assembles the confirmed group. Use Ctrl/Shift, leave out unrelated tracks, order and name roles, and enter one take name per job. Preview changes again. Stale work requires review with Reprocess or Archive and replace MOV. Do not remove a failed microphone to complete a take.
- North uses `01_MEDIA/040_AUDIO_RAW` and `01_MEDIA/030_AUDIO_CLEAN`. South uses `Sound/Mics` and `Sound/Masters`. WAVs and MOVs retain `CLEAN_` and `CLEAN_Synced_` names and adjacent JSON manifests. Click Raw/Clean at a scrubbed position. Choose a MOV microphone under Solo and switch between its source and synchronized audio. The folder button reveals the deliverable. A microphone preview is a local PCM copy of one stream. The original MOV goes to Premiere.

## Boundaries and recovery

Pepper validates the selected project, client, purpose routes, source membership, known filing records and local publication capabilities. The audio directories must exist as distinct immediate siblings. Missing, disconnected, private, linked, overlapping or unsupported layouts fail preflight. Older clients without saved routes use established legacy locations. The engine validates the media and confirmation digest, exclusively owns its durable queue and GPU thread, and performs all treatment, sync, verification, archival and publication. No change to the approved sound processing or worker profile defaults.

The trial permits local fixed drives only. Before confirmation and recovery Pepper probes a temporary hard link, rename and readback. The worker uses its directory lock, staged files, journal and verified pair recovery. Keep all WAVs, sidecars, `.audio-archive` and any pending journal intact. Reconnect the original drive, open the original project and resume explicitly. If a foreign file appears, preserve it and resolve ownership before retry or preview a new name. A failed sync retains the verified WAVs. A new preview is required after source changes. These checks assume cooperating local writers. No live NAS, network share, removable-drive or cross-PC writing was tested or enabled.

Cold Pepper startup reads component metadata and durable history without launching the child. It does not restore running jobs automatically. First worker use verifies the pinned files, then checks JSONL v2 ready, runtime version and frozen identity. Preview and sync do not request engine preparation. Driver presence is a hint. Actual CUDA availability is checked on demand by the engine, with no CPU fallback. The queue button remains available across clients. The normal close guard includes audio work. At exit Pepper requests shutdown and waits for the worker to finish its safe boundary. A hung native operation could delay exit. The interruption test below exercised worker shutdown directly. The interactive close warning during an active render was not independently timed.

## Component and rollback

| Item | Trial value |
| --- | --- |
| Runtime | `5.0.0-trial.1`, JSONL v2, PyInstaller onedir, model export format 2 |
| Trial profile | `com.pepper.audio.d71b` with separate app data. Automatic update checks and deep-link registration suppressed for the trial build |
| Private package | `C:\Temp\Pepper5-d71b\Pepper-Audio-Trial.zip`, 4,479,080,410 bytes, ZIP64 |
| ZIP SHA-256 | `5da825f1dcc4b9c054bba564641972d35cb2c88f0ecc7dbef3c3dc53f952017d` |
| Extracted Pepper SHA-256 | `32c10eaae4fc6ff536a55f705900b52c0c5b71590c4467ceac834f94dfa68ee0` |
| Installed PepperAudio.exe SHA-256 | `7a2d338cab3ca7bafebe5c26ef2b566c8633c631a0cf163d8bf36f57be60327a` |
| runtime.json SHA-256 | `08ec7988d4f8472f2a81ed2df9f796d11a35dadfcfb0883ffc32ae6cff1cbf3e` pinned in `src-tauri/audio-runtime.sha256` |
| Component state | `%LOCALAPPDATA%\com.pepper.audio.d71b\Audio` per Windows user on this PC, including component.json, queue, audition and immutable installation slots |
| Active / previous | `87630b0f-56a3-41c1-8ee5-331f1a5e89e9` / `7e911ab5-b28d-4bd6-8ff2-16813c7a7762` |

The optional package is separate from regular Pepper updates. Each setup copies files into a fresh temporary slot, verifies hashes and switches the pointer only after verification. Keep the matching package next to Pepper for Repair. After work finishes, **Repair** creates a new verified copy, **Roll back** verifies and swaps the previous slot, **Disable** leaves media and queue records on disk and **Enable** rechecks the slot. The [measured Tauri commands](docs/audio-phase-5/trial-component.json) took 13.658 s for repair, 5.217 s for rollback, 8 ms for disable and 4.519 s for enable. These were exercised through the trial command harness. Rollback was between two copies of this same pinned version. Cross-version migration and rollback remain unproven. Older slots, audition cache, durable jobs and output archives have no automatic pruning. Preserve the previous valid slot. Allow additional disk space for repeated repairs.

The runtime includes the trusted v2 denoiser export, native dependencies and local FFmpeg/FFprobe. No developer Python, sibling checkout, full training checkpoint or GUI is needed by the worker. Tests stripped Python and Resemble environment overrides and limited PATH to Windows System32. The model-free test removed the export from a separate copy. Sync and verified reuse succeeded without loading Torch. Missing CUDA caused explicit cleanup failure without an output. Corrupted installed files trigger repair. A missing export is tolerated for non-inference work on an installed component. A new installation still requires a complete verified package.

## Full interview proof

Both runs used fresh copies of `C:\Coding\resemble-enhance\tests\00018_Interviewer.WAV`. The original before and after testing matched `87db62525c4931ce5fd72b4e4a2ccb066cebe1f095e16288985d43aca770304f`. The reference was `C:\Temp\Dialogue-V2-Listening-a96f\03 - Dialogue V2 - Full interview.wav`. It and **both delivered WAVs** matched `c7c148cbe87cd6a2ab770e9923c21748364085f82084afc5a549994209fe4f35` after testing. No previous listening set was changed.

A temporary fixture driver inside the live development renderer used Pepper's preview and confirm commands for the two exact inputs. It required a single new clean decision each time. Both jobs emitted real file progress, file completion and terminal completion with no file skip. The driver was removed before packaging. Full decoded PCM comparison in 262,144-frame blocks found **zero differing samples** and zero maximum integer error over all 82,701,984 frames per output. That includes quiet passages, every 72-second hop and overlap, and the tail. Both were 28:42.958 mono 48 kHz PCM24 with a −1.00000087 dBFS sample peak.

| Measurement | North Performance | South Background |
| --- | ---: | ---: |
| Job | `1797858122351791800-6cefe270` | `1797858168905150800-cd66009c` |
| Preview through completion | 46.640 s | 58.174 s |
| Confirm through completion | 45.987 s | 57.587 s |
| Enqueued through completion | 45.460 s | 57.083 s |
| Preparation in resident worker | 127 ms | Warm reuse |
| Background yields | 0 | 24 |
| Renderer status round trip, median / max | 2 / 6 ms | 3 / 19 ms |
| Sampled process working set peak | 4.008 GiB | 4.115 GiB |
| Windows dedicated GPU peak | 4.194 GiB | 4.206 GiB |
| Windows shared GPU peak | 70 MiB | 70 MiB |

[Measurement data](docs/audio-phase-5/comparison.json) · [Performance WAV](C:/Temp/Pepper5-d71b/Studio/1_Audio%20trial/North/01_MEDIA/030_AUDIO_CLEAN/CLEAN_Performance.wav) · [Background WAV](C:/Temp/Pepper5-d71b/Studio/1_Audio%20trial/South/Sound/Masters/CLEAN_Background.wav)

The Phase 3 references were 47.74 s and 56.01 s. These are single observations with a resident worker. Preview totals exclude first launch, setup and editor think time. Performance followed idle model release with libraries already resident. Background reused the prepared model. Status probes were issued about every two seconds. Their timing measures application message responsiveness, not dropped frames in an editor.

Windows lifetime peak working set was 4.151 GiB. Process GPU counters and working set were sampled about every 200 ms. Torch peak allocated/reserved was 3.204/4.053 GiB. Idle release was recorded after 30.078 s with zero allocated and reserved. Windows still reported about 157 MiB dedicated and 70 MiB shared, with the process and libraries resident. No inference was needed to restore history.

## What ran

**Development UI.** Selected Host.wav, previewed and explicitly started cleanup, observed live progress, publication, refresh and playback. The compact top-bar queue showed work across the two client folders. [Preview](docs/screenshots/audio-phase-5/preview.jpg) · [Progress](docs/screenshots/audio-phase-5/progress.jpg) · [Playback](docs/screenshots/audio-phase-5/play.jpg) · [Background](docs/screenshots/audio-phase-5/background.jpg)

**Packaged UI.** An initial release build created `CLEAN_Synced_Interview.mov` from exactly Host then Guest with edited roles. A role change invalidated the first preview. Job `1797858589865545900-cc2ee2d6` finished with Torch unloaded. [Stream checks](docs/audio-phase-5/streams.json) found only two mono PCM24 48 kHz streams of 390,000 frames with labels Mic 4 Host and Mic 3 Guest. The deliberate 125 ms Guest lag was measured as 6,000 samples at all three anchors. Padding Host by 6,000 made the two decoded streams identical. Both stream hashes matched the sidecar. The final build corrected first-switch offset handling, preserved the sync position on microphone changes and played the second solo stream. [Group](docs/screenshots/audio-phase-5/order.jpg) · [First solo](docs/screenshots/audio-phase-5/solo.jpg) · [Synced position](docs/screenshots/audio-phase-5/sync4.jpg) · [Raw position](docs/screenshots/audio-phase-5/raw4.jpg) · [Second solo](docs/screenshots/audio-phase-5/secondmic.jpg)

The final release executable started without a worker, then previewed Guest.wav on demand and cleaned it under job `1797858947830368400-a415d474`. Ready to preview took 185 ms. Cold model preparation after the preparation event took 2.322 s. Enqueued to completion took 3.435 s for the 8.125 s recording. Pepper retained the raw selection, exposed the clean counterpart, restored verified jobs across clients and released the engine at idle. [Startup](docs/screenshots/audio-phase-5/starting.jpg) · [Review](docs/screenshots/audio-phase-5/guestreview.jpg) · [Queue](docs/screenshots/audio-phase-5/guestqueue.jpg) · [Result](docs/screenshots/audio-phase-5/guestdone.jpg)

**Archive and frozen worker.** Verified the ZIP CRCs, the executable digest and all 2,884 manifest entries, extracted again, checked Windows activation context and rehashed the extracted runtime. Launched the extracted Pepper.exe on this PC with the existing trial profile. A direct invocation of the extracted worker used fresh copies of the included synthetic files. It found [6000, 0] samples of padding without Torch. Two confirmed duplicate requests queued while paused completed with the second skipping the verified file. Combined cleanup and sync reused Host unchanged, created Guest and published the MOV.

In separate worker tests, submitted two clients to a paused FIFO, resumed, cancelled the 82 s multi-chunk cleanup after progress, verified the second client's three-mic result and retained the low-confidence Room warning with reference and offsets. Cancellation acknowledgement was 3.6 ms and terminal cancellation took 2.090 s. Retried the file, shut down during work, restarted, checked interrupted state and explicitly resumed. Warm short jobs took 1.003 and 0.914 s. Inserting a foreign file at sync start forced partial success without altering it or losing either WAV. After preserving the conflicting file elsewhere, sync-only retry succeeded. Legacy enqueue was rejected. With no weights and CUDA hidden, verified reuse and a fresh raw sync completed without Torch. With the model present and CUDA hidden, a new clean request failed clearly. Recovery, missing-dependency and fault injection tests used the packaged worker protocol or unit tests, not clicks through every UI state.

**Automated checks** ran in the working repositories. Build outputs and test logs were separated from existing installs.

| Command | Result |
| --- | --- |
| `node --experimental-strip-types --test tests/*.test.ts` | 125 passed, including delay/position regression |
| `npm run build -- --outDir C:/Temp/Pepper5-d71b/verified-dist` | TypeScript and Vite passed. Large JS chunk warning |
| `cargo test --lib --offline -j 5` in src-tauri with isolated CARGO_TARGET_DIR | 200 passed, 9 ignored including live and benchmark cases. New route, membership, disabled purpose, filing, removed folder and hard-link tests |
| `.venv\Scripts\python.exe -m unittest discover -s tests -v` in resemble-enhance with CUDA_VISIBLE_DEVICES=-1 | 49 passed, 1 existing real-audio smoke skipped for absent ./test fixtures. Includes concurrent publishers, interrupted sidecar link, archive recovery, stale confirmation, duplicate queue, retry and allocation fallback |
| `git diff --check` in Pepper | Passed with checkout line-ending notices |

### Reproduction and evidence

The engine checkout contains `PepperAudio.spec`, `pepper_worker.py` and `build_pepper_audio.py`. To rebuild from its existing venv use `.venv\Scripts\python.exe build_pepper_audio.py <new-output-directory> C:\Temp\resemble-phase1-v2`. Verify the fresh export and package before pinning its printed runtime.json digest and rebuilding Pepper. Do not assume a rebuilt binary has this digest. The separate trial source is at `C:\Temp\Pepper5-d71b\dev`. It uses a trial identifier, title, port 1495, local Studio default, expanded North, disabled startup update check and optional test logging. These trial overrides were excluded from the working repository. The isolated build used Vite then `cargo build --offline --release --features tauri/custom-protocol -j 6` from its src-tauri. The developer-only timing driver is absent from the ZIP.

Local evidence under [C:\Temp\Pepper5-d71b](C:/Temp/Pepper5-d71b/) includes `measureTrial.ts`, `trial-results.json`, `trialRepair.ts`, `monitor.py`, `dev-resources.jsonl`, `compare.py`, `comparison.json`, `packaged.jsonl`, `mov.py`, `streams.json`, `final-hashes.json`, `frozen.py`, `frozen.out`, `checks-6fb08c`, `roundtrip.py`, `roundtrip.log`, `checks-a4be71`, `bundle.py`, `bundle.log`, `unpack.py`, `unpack.log`, `verified-node.txt`, `verified-build.txt`, `final-rust.txt` and `final-engine.txt`. These are local trial records. Only send the synthetic ZIP for a private test if separately authorized.

## Limits and recommendation

- Cold frozen worker readiness was 26.4–27.2 s on this machine, plus package verification in Pepper. AVG CyberCapture appeared during launches and sometimes displayed a temporary console. Two earlier manually copied development executables produced Windows SideBySide XML errors. The final archive passed activation and actually launched after extraction. Security settings were left intact. Investigate startup latency and signing before any rollout.
- A clean second NVIDIA PC and an idle disposable Premiere session were unavailable for safe testing. Use the checklist for fresh setup, role mapping, stream order, solo, alignment, scrubbing and dropped frames during cleanup. The extracted copy here shared the trial profile. No second-machine, live NAS or Premiere performance claim follows from the local tests.
- **Recommendation** — keep Phase 5 manual and local for review. Resolve cold startup and repeat the offline setup and editing tests on the second PC before considering wider adoption. Any shared-storage publication needs a separate filesystem and multi-writer recovery design. Leave WPF deferred and Phase 6 untouched.
