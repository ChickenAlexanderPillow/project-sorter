# Pepper efficiency tracker

Started 18 December 2026. Keep the original proposal numbers when discussing changes. Update each row as work lands and add dated evidence below. Distinguish local tests, NAS measurements and released versions.

| # | Opportunity | Status | How to verify |
|---|---|---|---|
| 1 | Persistent local SQLite project index | Backlog | Compare cold and warm project opens. Reconcile changes from another PC, retain full refresh and flag stale offline data. The NAS remains authoritative. |
| 2 | Stop polling every client for approval progress | Part of the [Docker to Pepper handover](RENDER_POOL_PROGRESS.md) | After cutover, check idle directory reads on both PCs. Verify active progress, completion and recovery without per-client staging scans every five seconds. No separate watcher change planned. |
| 3 | Reduce large media transfers in Collect and Organise | Same-volume moves tested locally and on NAS. SMB measurements pending | Count whole-file passes, test corruption and retries, then compare elapsed time and SMB bytes on matched workloads. See below. |
| 4 | Share project change discovery between PCs | Backlog | Review what the Pepper approval workers already provide before adding a service. Verify both PCs converge after disconnection and retain direct NAS fallback. |
| 5 | Reuse media analysis across workflows | Backlog | Count probes for unchanged media across Collect, Edit, Project Health, Review and Publish. Reuse metadata, hashes, thumbnails, waveforms and transcript availability where safe. Invalidate on change. |
| 6 | Schedule background work by priority | Backlog | Measure playback and interaction during Collect, Publish, approval processing, indexing and rendering. Preserve active transfers and writer heartbeats. |
| 7 | Shared lightweight previews | Backlog | Measure playback bandwidth, seek accuracy and storage overhead. Keep original media available and check timestamp alignment. |
| 8 | Reduce interface updates | Import status polling shared in development. Wider profiling pending | Profile large client lists and media grids. Check row rendering, timers, inactive players and WebView memory after switching views. |

## Measurement backlog

Consider an Advanced performance monitor for directory scans, full-file reads, copied bytes, verification time, refresh duration, background work and cache hits. Keep application I/O counts separate from actual SMB traffic.

## 8. Import status refresh

### 21 December 2026 - Faster recovery from stale shared files

- Pepper retries a mismatched snapshot after 40 ms. If both reads fail validation, the first cooldown is 500 ms, allowing the next normal 750 ms poll to try again. Repeated mismatches double the cooldown up to 12 seconds. A disappearing lock triggers one recheck of both locks.
- The overview follows the import screen's progress, lock and session requests for the same project. At steady polling rates this removes three duplicate commands every 1.5 seconds, reducing 13 commands to 10. The overview resumes independent polling when the workspace stops refreshing.
- Simulated time tests covered cooldowns, recovery, project isolation and polling handoff. The Remote project opened normally in the development app. The original NAS delay was not reproduced. Actual SMB traffic and cross-PC recovery time remain unmeasured.

## 3. Collect and Organise

### 21 December 2026 - Skip full readback on unchanged moves

- Supersedes the staged checksum step below. After Collect verifies the copy, Organise checks the staged file type, size and preserved modification time. It confirms the published file before committing. A missing, uncertain or changed timestamp triggers SHA-256. A size mismatch stops filing. A same-size change preserving modification time can go undetected.
- Full verification remains for actual copies, reuse of existing destinations and recovery of a published move. Collision tests cover both normal moves and fallback verification.
- Local six-file benchmark (192 MiB) took 63 ms for Organise with zero full-file hashes, down from 146 ms. Rust library suite passed 192 tests with 9 ignored. Ran the benchmark and `organise_live_nas` separately. Temporary fixtures under `Z:\Pepper-QA-1812` confirmed zero hashes for a normal move, shared assignments, retries and recovery. The test directory was removed. No release or production bandwidth measurement.

### 21 December 2026 - Import, review and verification

- Collect checks source identity before pre-hashing equal-size media. Guarded new files still get a streaming SHA-256 and independent destination readback. Retries recheck the existing copy. A Windows read guard also avoids a second hash during legacy metadata backfill. Short FFprobe calls wake on process exit.
- Large-file verification overlaps reading and hashing with two bounded buffers. The same loop handles Collect and Organise. Folder and routing results last for one preview only. Confirmation reads the manifest once under the writer lease and checks the review against that snapshot.
- The workspace shares its first manifest load with polling. Unassigned arrivals leave an open review alone. Polling still runs every 750 ms and respects outstanding edits.
- Run `cargo test --manifest-path src-tauri/Cargo.toml --lib measure_ingest_batch -- --ignored --nocapture` on Windows. One local before/after comparison with six generated 32 MiB files, one client and no collisions gave Collect 1.625 s to 1.371 s, 100 backend previews 62.1 ms to 37.2 ms, and Organise 175 ms to 146 ms. Standalone Collect hashes fell from 11 to 6, saving 160 MiB of source reads. These timings cover synchronous backend calls on local disk. Camera formats, shared NAS loads and live UI timing remain unmeasured.
- Rust library suite passed 189 tests with 9 ignored. The benchmark above passed separately. TypeScript and 25 ingest tests passed.

### 18 December 2026 - move-first Organise

- Organise moves a verified Pepper batch file to the last outstanding client on the same volume. It copies earlier assignments, keeps the inbox while clients are pending, and leaves original source media alone. This applies to future filing only. Project Health's Copy to NAS remains a copy.
- A move uses a private `.moving` name inside the client folder. Pepper verifies SHA-256 there, publishes by rename without replacement, and records the final location for retries and reclassification. The manifest backup also receives the filed location. The journal and `_INGEST/state/pending-move.json` support recovery under the writer lease. Restore a staged file to the inbox or verify and finish recording an already published file. Never discard an ambiguous copy.
- In-place originals, uncertain ownership, shared inbox paths, cross-volume moves and blocked renames use verified copying. Matching existing files are reused with the inbox retained. A moved file has no separate inbox backup.
- One eligible 100 GB file needs about 100 GB of logical verification reads and no new media write, compared with 300 GB of logical I/O for the optimised copy path. Actual SMB traffic and elapsed-time savings are unmeasured.

- Verification on Windows passed 188 Rust tests with 8 ignored. Ran two ignored tests separately in temporary folders under the Pepper QA NAS share. Both passed, covering shared assignments, staged and published interruption recovery, retries and Project Health copying. Local tests also covered locked media, originals imported in place, late collisions, same-size tampering and reclassification. Physical cross-volume moves and a real network outage remain untested.

### 18 December 2026 - Collect and copy fallback

- Collect can hash a new source while copying when a Windows read handle prevents writes and replacement. In-place sources, possible same-size retries and unavailable guards retain the initial hash. Check source size and modification time and read the staged file back independently.
- Organise compares each copy stream with the verified inbox SHA-256 before renaming the temporary file. Read the final destination back before committing. For a matching existing destination, check both inbox and destination without a second destination hash. Skip hashing different-size collisions in preview and filing.
- For one new client destination with no collision, organising 100 GB requires roughly 300 GB of logical file I/O instead of 400 GB. This counts one source read, one write and one verification read. It excludes metadata, caching and retries. It is not a network benchmark.
- The copy fallback retains both originals and inbox copies. Server-side copying remains an experiment pending NAS support and equivalent verification.
- Local Windows verification with `cargo test --manifest-path src-tauri/Cargo.toml --lib` passed 183 tests with 7 ignored. Generated fixtures confirmed the standalone hash reads for guarded collection, retry, filing and destination reuse. Same-size inbox tampering failed before rename and left no partial file. Project Health reuses the verified file ID while the corresponding Windows read handle is held. It falls back to rehashing for unguarded selections and limits retained handles to 128. A same-path version change and reversion selected the correct copies.
- Ran the ignored `project_copy_live_nas` test separately under `Z:\Pepper-QA-1812`. The generated 4 MiB fixture passed SHA-256 verification, collision preservation, retry reuse, recovery from a corrupt destination and source timestamp checks. Confirmed the temporary directory was removed. No production release or bandwidth benchmark.
- Next measurement on disposable media only — compare a new import, a retry, a shared assignment and a name collision. Record SMB bytes and elapsed time separately for Collect and Organise. Check both PCs before claiming a production speedup.
