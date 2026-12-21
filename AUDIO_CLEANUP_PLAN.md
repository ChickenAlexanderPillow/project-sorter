# Audio cleanup delivery plan

[Feature request 2](FEATURE_REQUESTS.md#2-clean-and-sync-audio-in-pepper) · [Start the engine work](AUDIO_ENGINE_KICKOFF.md)

**Status** — Planned, 21 December 2026. No production changes. Start with phases 0 and 1 in `C:\Coding\resemble-enhance`. Keep the current desktop app available through the Pepper pilot.

**Goal** — An editor can select raw recordings, clean speech, sync microphones and open verified outputs in Premiere. The same processing engine serves the standalone app and Pepper. Neither host needs the other installed.

## Evidence and open questions

Earlier exploratory measurements used a local RTX 4060 Ti with 8 GB VRAM, synthetic audio and the source worker. Reproduce them before setting performance expectations.

| Observation | Implication |
|---|---|
| 3 s WAV took 4.97 s on first submission and 0.10 s on a repeat with a different filename | The worker already reuses a loaded model. Separate process startup, first use and warm processing. |
| Full model parameters occupied about 1,359 MiB. The denoiser used about 41 MiB. An isolated load took 1.68 s versus 0.07 s | Export the exact trained denoiser at build time. These figures exclude CUDA startup, working memory and the rest of the installer. |
| Extracted and full models returned identical samples for 3 s and 82 s synthetic inputs | Promising inference check. Verify the complete file path, real speech and packaged worker separately. |
| Warm 82 s run took 9.90 s with the default limit of four chunks and 2.74 s with one | The file produced two chunks. Padding, precision and memory pressure all changed. Repeat after shrinking the model before changing defaults. |

## Delivery sequence

### 0. Establish a reproducible baseline

- [ ] Record the working tree, dependency versions, checkpoint identity, GPU, driver, available VRAM and settings. The inspected checkout was dirty at `5a56184`. Preserve local changes and ignored assets.
- [ ] Drive the existing desktop JSONL worker from a test harness. Use temporary client trees, deterministic audio and distinct output destinations. Check that timed jobs actually ran.
- [ ] Time launch to command acceptance, CUDA setup, imports, model load, first inference, decode, processing, write and sync separately where measurable. Collect GPU allocated/reserved peaks and wall time. Label unavailable measurements.
- [ ] Run at least three fresh processes and three warm repetitions per comparison. Report raw results and medians. Distinguish OS file caching from process restarts. Separate time hidden by warm-up from time actually saved.

**Exit** — A repeatable command, machine-readable results and reference outputs or hashes. Record existing test failures separately.

### 1. Build the standalone denoiser

- [ ] Export the trained denoiser weights and effective configuration from the trusted local full checkpoint. Include source and output hashes, format version and inference settings. Keep generated binaries outside source control.
- [ ] Provide a headless Python engine with explicit preparation, reusable inference, progress, cancellation and release. Load only the exported weights at runtime. Keep model ownership on one thread and avoid GUI imports or downloads.
- [ ] Compare with the full model using identical preprocessing, chunking, precision, overlap, postprocessing and output encoding. Change only the loader for this comparison. Run the isolated test with the full checkpoint unavailable to the candidate.
- [ ] Validate missing, incompatible and corrupt artifacts, absent CUDA, two successive jobs, cancellation and recovery. Keep the original loader selectable as the reference.

**Exit** — Demonstrate equivalent audio, reduced model footprint and measured startup costs. Report discrepancies before switching any default. This is the first implementation handoff.

### 2. Move the file pipeline behind the engine

- [ ] Extract decode, resampling, cleanup, output encoding and sync from the legacy GUI dependencies. Retain existing formats, naming, channel order and Premiere-compatible multichannel MOV output.
- [ ] Keep the WPF JSONL contract compatible. Define job, client and take identifiers, lifecycle events, progress, per-file outcomes, structured errors, cancellation and shutdown. Keep stdout reserved for the protocol. Test Windows startup and shutdown for deadlocks.
- [ ] Validate inputs and discover completed work before acquiring CUDA. Record source fingerprint, settings, engine version and validated output in a manifest. Treat legacy matches as unverified until reconciled.
- [ ] Stage and validate outputs before publishing them on the destination volume. Never replace originals or silently overwrite earlier good results. Recover interrupted work and retry sync independently using all verified tracks in the take.

**Exit** — The headless worker completes single, multi-mic and mixed-client queues without either GUI. A failed sync leaves individual tracks available and reports partial success. Repeating a completed job skips GPU work.

### 3. Optimise startup and sustained throughput

- [ ] Compare on-demand preparation with background preparation after desktop launch. Accept queue commands while preparing. Warm the actual inference path using a short synthetic input. Show ready only after successful preparation.
- [ ] Benchmark one, two and four chunks with fixed precision first. Test padding of short tails, then precision separately. Keep overlap and seam behaviour fixed. Check whether compilation actually runs before considering its startup cost.
- [ ] Test under GPU contention. Select a conservative batch size from measured free memory and throughput, reduce it on allocation failure and retain a known-safe setting. Compare per-batch cache clearing with releasing memory at idle.
- [ ] Measure queue latency, cancellation delay and GPU memory after idle release. Avoid starting duplicate workers or warming a GPU for an empty queue in Pepper.

**Exit** — Choose defaults from repeated end-to-end measurements on short and long files. No quality regression, unbounded memory growth or silent CPU fallback. Keep a manual override for diagnostics.

### 4. Prove the existing desktop experience

- [ ] Connect the WPF shell to the new worker behind a reversible setting. Move recursive folder scans off the UI thread. Keep drag-and-drop, queue, retry and cancel responsive. Distinguish preparing, cleaning, syncing and partial failure.
- [ ] Exercise the actual GUI, then the frozen executable. Check launch, immediate drop, later drop, multiple groups, close during work and relaunch. Compare against the reference with approved interview copies.
- [ ] Update the worker spec and dependency installer. Include the exported model, required libraries and FFmpeg. Keep the app and runtime independently versioned. Verify offline inference, package integrity, compatibility checks and rollback on a clean NVIDIA PC without developer tools.

**Exit** — A tested standalone package and a documented restore path. Record packaged startup and installer size separately. Keep the previous runtime available. Release only when authorised.

### 5. Integrate manual cleanup into Pepper

- [ ] Consume a versioned worker artifact from the audio project. Pepper owns client selection, workspace paths, job supervision and UI. The engine owns audio processing. Avoid dependencies on sibling checkouts.
- [ ] Offer optional runtime setup on first use with GPU preflight. Keep normal Pepper startup and updates independent. Start preparation when an editor requests cleanup or an eligible job is imminent.
- [ ] In Edit, offer **Clean audio**, select raw recordings and confirm take groups. Resolve configured raw and clean folders. Keep client and take boundaries explicit. Show compact progress, cancel, retry and reveal output.
- [ ] Refresh only the affected client. Compare original and cleaned playback at the same position, accounting for timing offsets. Keep editing available throughout.

**Exit** — A second PC can install the component through Pepper, process a test client and import the results into Premiere without the desktop app. Disabling the feature leaves existing media usable.

### 6. Pilot automation and roll out

- [ ] Add opt-in workspace preferences for cleanup after Organise and automatic sync. Queue only verified, fully organised inputs. Ask for confirmation when grouping is ambiguous. Never gate editing or publishing on cleanup.
- [ ] Prevent duplicate work across PCs with shared job identity and ownership. Test concurrent submissions, NAS disconnection, stale ownership, restart and changed inputs. Preserve completed work and flag uncertain state.
- [ ] Pilot with one workspace, review timings and listen to representative outputs. Document setup, recovery and disabling automation. Expand only after the pilot passes. Roll back by stopping new jobs, safely draining active work and restoring the previous worker.

**Exit** — Editors can reliably go from Organise to Premiere with verified clean tracks. Record the tested build, devices, evidence, limitations and rollback result.

### 7. Optional follow-up

Evaluate Project Health checks for silence, clipping, drift and sync confidence. Calibrate against reviewed recordings before surfacing warnings. Consider Render Pool dispatch separately once local recovery is proven. Test GPU scheduling, shared paths, worker compatibility and ownership on two physical PCs before enabling remote jobs.

## Verification checklist

| Scenario | Required evidence |
|---|---|
| Short, silent, low-level and noisy audio | Correct duration, sample rate, channels, finite samples and comparison against reference |
| Just before, at and after chunk boundaries, plus a long interview | Compare seams, tail, speech detail and drift. Listen to approved speech copies before release. |
| Two or more microphones and separate takes | Check sync at start, middle and end, channel order and correct take membership in Premiere |
| Interrupted write, full disk, lost NAS or cancelled job | Original hashes unchanged, no partial output reported ready, successful retry |
| Missing runtime, incompatible GPU or memory pressure | Actionable status, responsive queue and controlled recovery |
| Existing outputs plus a new or changed microphone | Reuse verified results, refresh the affected sync and retain prior good versions |

For each phase, record date, build or working-tree identity, evidence location, results and remaining gaps. Mark source, packaged, GUI, NAS and physical-PC checks independently.
