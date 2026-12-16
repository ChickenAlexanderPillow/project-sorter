# Pepper render pool and shared thumbnail generator

**Implementation brief · 15 December 2026 · Parallel development**

Start with the [phase tracker](RENDER_POOL_PROGRESS.md). Work on one phase per conversation. The tracker records what has actually been built, tested and released.

## Mandatory for every phase and every future session

Build the entire new architecture alongside production. Keep existing functionality running and unaffected. These rules override any later migration, deployment, test, rollback or cutover instructions in this plan until the user explicitly approves the relevant live change.

- Never modify, restart, rebuild or replace running production containers or services. Leave live schedules, production databases, credentials, approval processing records and client media untouched.
- Use isolated development directories, separate state and ports, and synthetic test media. Prefer separate development worktrees and isolated Docker Compose projects wherever practical. Preserve all existing uncommitted work. Inspect production configuration only where necessary and keep secrets out of evidence.
- Keep new features disabled by default in production. Preserve the original architecture for rollback. No switchover without explicit user approval. Rehearse release procedures on isolated fixtures until then.
- Stop at the current phase. Record real evidence and open gates in the tracker. Phase 1 requires genuine two-PC results. Never begin Phase 2 automatically.

## Develop on PC A through Phase 6

**Physical PC B is first needed in Phase 7 for installation and compatibility checks, then in Phase 8 for acceptance.** Until then, PC B can stay off. Do not request an install, a launcher run, access to B, or a two-machine retest during Phases 2–6. This decision supersedes earlier handoffs that put B's Docker check before Phase 2 or Phase 3. Start each phase only on the user's request.

Pair 07 verified the standalone protocol on two physical Windows PCs. Preserve that evidence. Phase 1 stays open for B's Docker mount check and final review in Phase 7. This deferred work does not block isolated development. Each of Phases 2–6 can pass its development tests on A and unlock the next development phase. Record those results as **Verified on PC A**, with physical tests still due. Simulation cannot close the outstanding physical checks or authorise release.

### Reusable two-worker simulator

Build this first in Phase 2 and reuse it in Phases 3–6. From the isolated development worktree provide one documented command to launch both workers, one to run repeatable scenarios and one to stop only the simulator's own processes. Keep it opt-in and disabled in production.

- Run two independent processes on A, labelled **Dev A** and **Simulated B**. Give each its own stable development ID, fresh session ID on restart, settings, state directory, cache, logs and loopback ports. Never impersonate a real installation or relax the Phase 1 probe's two-machine identity checks.
- Share only a new marked test workspace and synthetic inputs. Use a new run namespace on local disk for routine tests and an isolated NAS test directory for SMB rehearsals. Never reuse pair 07, production directories, real worker registrations or live schedules. Use separate Compose project names and isolated volumes for each stack when containers are needed.
- Exercise the same worker, guard ordering, immutable generation records, publication and recovery code as the intended system. Inject independent loads, Adobe export signals, pauses, offline states, delayed visibility and network failures at the test boundary. Stop and restart either process without affecting the other. Use a fake renderer initially and counting mocks for external services. No paid calls.
- Record what ran on real hardware and what was injected. Both processes share a host, GPU, OS caches and NAS connection. Single-host results cannot establish independent GPU throughput, cross-PC SMB coherence, reboot behaviour or physical failover. Carry those checks to Phases 7–8.

## Outcome

Two matching Windows editing PCs share approval renders and thumbnail projects over the existing office NAS. With either PC off and the NAS online, the remaining PC can render approvals, ingest new eligible videos, transcribe through the OpenAI API, edit projects and publish thumbnails. Closing Pepper leaves background work running. With both PCs off, work waits until one returns.

No new hardware, NAS application installation, permanent coordinator PC or public endpoint is assumed. Both PCs have installation and NAS read/write access. NAS administrator access is unknown. Verify actual permissions under the background process account.

### Decisions agreed with the editors

| Area | Behaviour |
| --- | --- |
| Approval scheduling | One active approval per PC. Prefer the less busy eligible PC. Alternate when equally busy. Different videos can run in parallel. Each video stays on one PC for the whole attempt. |
| Adobe exports | Finish an approval already running. Hold new approvals on that PC while Premiere or Media Encoder exports. An open editing application alone does not mean an export is running. |
| Pepper | A compact indicator opens the shared queue and both machines' status. Editors can pause their own PC and retry failed jobs. Priority and reassignment belong in Advanced. |
| Generator | Each PC runs its own local UI and API. Share saved projects and assets on the NAS. The first editor holds editing control. The other can view and request handover. |
| Automation | Either PC can pick up new work. Only one owner may submit a given transcription or generation step. Keep OpenAI transcription. Exclude OpenCut. |
| Existing workflows | Preserve approval naming, version history, explicit identity refresh, clean exports and Pepper's Send for review flow. Keep automatic Frame.io uploads disabled. |

The mechanisms, timeouts and layout below are proposed defaults. Validate them in the pilot. Taskmaster, unrelated n8n workflows and remote access are outside this release.

## System boundaries

Each PC runs a local background worker, its own renderer, and the thumbnail web app and API. Keep interactive notifications in the signed-in Windows session. Pepper reads shared status and sends local worker commands. The NAS stores coordination records, immutable project revisions and shared assets. Existing client media stays in its current folders.

| Working directory under C:\Coding | Starting points |
| --- | --- |
| project-sorter | `src-tauri/src/lib.rs` for `scan_approval_progress`, identity refresh and Tauri commands. Reuse `src-tauri/src/computer_names.rs` and `.pepper/computer-names.json` for display names. UI in `src/App.tsx`, `src/App.css` and components. |
| approval-flow | `approval-watcher.mjs` already checks stability, locks an exports directory, rechecks state and stages publication. Inspect `approval-review-renderer.mjs`, `docker-compose.yml` and `test-identity-flow.py`. Check whether this folder is versioned before editing. |
| thumbnail_decoupled | `services/project.py`, `services/identity.py`, `api.py`, `frontend/src/App.tsx`, `api.ts`, `idb.ts`, `identity.ts`, `render.ts` and `lowerThird.ts`. Inspect actual deployed mounts as well as source. |
| n8n-1 | Read `AGENTS.md`. Inspect `docker-compose.yml`, `automation/n8n-thumbnail-ingest.mjs`, its cutoff files and `automation/test-thumbnail-identity.mjs`. Use pnpm for package operations. |

Current services resolve the same NAS through different paths, including `/production` and `/mnt/production`. Read the actual mounts and verify both resolve a common test sentinel. Use only PC A's isolated test mounts in Phases 2–6. In Phase 7 verify the corresponding dependency or an isolated equivalent on physical B. Keep machine-specific paths, credentials and API base URLs out of shared records.

## Proposed shared contract

Use a configured workspace root. The tree below is relative to that root. Exclude it from media, ingest and client discovery. Keep test roots separate from production and invisible to live scanners.

```text
.pepper/
  render-pool/v1/
    workers/<worker-id>/<session-id>/   immutable status and heartbeat records
    jobs/<job-id>/                 immutable events and per-attempt evidence
    locks/                         coordination handles and ownership records
    commands/<command-id>.json
  thumbnail-projects/v1/<project-id>/
    revisions/<revision-id>.json
    assets/<content-hash>.<ext>
    edit/                          edit ownership and handover requests
```

- **Identity.** Generate a stable installation UUID once per PC and a fresh session UUID per worker start. Display friendly computer names. Include a schema version and workspace ID. Refuse incompatible writers. Validate IDs as safe path components and resolve relative paths beneath approved roots, rejecting traversal and link escapes.
- **Workers.** Record worker/session IDs, software version, capabilities, last heartbeat, current job, pause state, Adobe export state, CPU, GPU encode load, available memory and a reason when unavailable. Sample locally. Missing or stale telemetry must never look like zero load.
- **Jobs.** Record job ID, kind, workspace-relative source, source fingerprint, optional refresh request ID, state, priority, enqueue sequence, preferred worker, owner/session, generation, attempt ID, heartbeat, stage, progress, result references and sanitised failure. Keep secrets and transcript contents out of queue events.
- **Lifecycle.** Waiting for stable input → queued → claimed → running → validating → publishing → complete. Record failed, interrupted and needs-review states. Retry as a new attempt of the same logical job. Record each command ID once and show its acknowledged outcome. Terminal jobs stay terminal unless an explicit new request warrants work.
- **Identity across moves.** Derive a stable key from workspace, job kind, canonical source identity and content/version evidence. Track original, normalised and PENDING aliases. Distinguish subsequent exports and explicit refreshes. Never use a drive letter, worker name or company display text as the key. Preserve existing importer project IDs and collision handling.

### Ownership and recovery

1. Prove an exclusive, server-enforced SMB handle or equivalent on the actual clients. Use a short shared scheduler guard for picking jobs, recording the last winner and issuing monotonically increasing claim generations. Release it before encoding or API calls. Serialize publication per exports folder and project mutations per project. Specify one lock order in phase 1.
2. Re-read authoritative state under the guard. Bind writes to the current session, generation and attempt. Use unique staging paths on the destination share. Flush, close, validate and atomically promote records using the primitive proven in phase 1. Keep recoverable prior revisions. A heartbeat, file timestamp or read-then-rename check alone cannot exclude a stale writer.
3. Separate liveness from ownership. Start with a 10-second worker heartbeat and mark scheduling unavailable after three missed beats. Existing approval locks default to 30-second heartbeats and 10-minute stale detection. Reconcile these mechanisms explicitly. A disconnected owner must stop committing. Require confirmed exclusion of the previous writer and reconciliation of staged and published results before takeover. If the share cannot guarantee this, stop automatic takeover and document the alternative before rollout.
4. On disconnect, preserve local drafts and private attempt files. Show the queue as unavailable. Do not publish, submit paid requests or claim new work until ownership is verified. On recovery, compare fingerprints, committed results and attempt records. Resume safe stages or restart rendering from the retained source. Never delete another worker's staging files.
5. Keep shared state authoritative. Local SQLite databases, including approval status and thumbnail indexes, are rebuildable caches. Do not open a common SQLite database over SMB. Do not copy a live database file without a consistent backup.

### Scheduling and Adobe detection

Workers use the same snapshot and deterministic ranking under the scheduler guard. Select by Advanced priority then oldest eligible job. Exclude paused, offline, exporting, occupied or incompatible PCs. Use measured, smoothed GPU encoder and CPU utilisation with memory headroom. Start with a small tie band and favour the machine that did not win last. Expire stale preferences if the preferred PC never claims. Log the decision in plain language. If both PCs are exporting, leave approvals queued.

Build a Windows-side export signal prototype before relying on Docker telemetry. Test direct Premiere export, Media Encoder queues, playback, idle Adobe apps and the worker's own FFmpeg encode. Combine verified signals with a manual pause override. Surface unknown detection explicitly. Do not promise reliable Adobe detection until demonstrated on both machines.

## Delivery phases

### 1. Prove the NAS coordination protocol

The [standalone probe and runbook](tools/render-pool-probe/README.md) test a Windows job handle followed by a short scheduler handle, plus immutable, non-replacing claim/completion slots. Check [the current evidence and remaining gates](RENDER_POOL_PROGRESS.md) before rebuilding or preparing another run. The two Windows clients verified the core protocol in pair 07. PC A passed its isolated container check. Defer B's mount check and Phase 1 sign-off to Phase 7. Do not repeat the verified Windows run for this.

**Findings to carry forward.** In physical testing, continuously opening a replaced filename could return a complete old version for at least 60 seconds. A missing name could also remain invisible for several seconds after publication. Do not use an overwritten JSON file as an authoritative head, heartbeat or queue. Use immutable, attempt-bound records. A takeover and the old attempt's completion must compete for the same write-once slot. Confirm known publications by retrying missing reads within a bound and validating every link in the history. Fail closed on corrupt data or unresolved ownership. Never turn a missing read into permission to repeat work. Signals are hints only. No machine-wide cache adjustments. The probe's fixed counters and quiet periods are diagnostic only.

**Lead model.** Build a standalone two-client probe using synthetic files, explicit isolated roots and a unique run ID. Exercise the same Windows accounts and container mount paths the workers will use. Test concurrent exclusive claims, renewal, simultaneous stale recovery, atomic replacement, cross-client visibility, disconnect, sleep, process death, clock skew and a resumed old writer. Simulate disconnects within the test harness without disrupting office networking.

**Pass gate.** Across at least 100 contested claims, exactly one accepted owner per generation and no partial records. An old writer cannot replace a newer result. Record both machine IDs, timings, failures and the chosen primitive. Two local processes are useful rehearsal only. If the real two-PC test is pending, keep the gate open. Remove only verified probe-owned files.

### 2. Worker, queue and load balancing

**Sol.** Build the reusable two-worker simulator above on PC A. Implement the verified Windows coordination contract behind an opt-in switch. Reuse the existing watcher where practical. Add registration, telemetry, queue discovery, stable job keys, deterministic scheduling, pause/drain, retry and shared status. Use a simulated renderer first. Define versioned command and status fixtures for Pepper and both backends.

**Development gate on A.** Run the simulator with alternating ties, unequal loads, both workers busy, offline peer, simultaneous scans, stale metrics, delayed commands and one or both workers exporting. Test actual telemetry and Adobe detection on A where available. Mark simulated signals explicitly. Two different jobs can run concurrently. Each worker runs at most one approval. Pause persists across restart and lets active work finish. Verify retry, drain, crash recovery and stale writer rejection. Stop the simulator and confirm no production settings changed.

### 3. Integrate approval rendering and recovery

**Lead model.** Wrap `acquireExportsLock`, `normalizeExport`, `processCandidate` and `publishStagedReview` in the agreed ownership protocol. Keep `_state/approval-watcher.json` compatible, including existing absolute-path keys. Retain source stability checks, Adobe intermediate detection, cutoff rules, FINAL exclusions and eligibility for all approval client types. Preserve NVENC settings and existing CPU fallback. Keep progress markers readable by Pepper.

Use attempt-specific staging and a recoverable publication journal for video, JSON, archived versions, sidecars, clean-source moves and refresh markers. Check ownership and input freshness at each irreversible boundary. Reconcile a crash between any two steps. Run only one discovery path per workspace during transition.

**Development gate on A.** Exercise both isolated worker identities with short synthetic clips using A's GPU and CPU fallback. Use simulated encodes for concurrent scheduling if needed. Race the same export and interrupt encoding, validation, publication and PENDING moves. Verify one valid published version, correct history, unchanged original bytes and no upload. Rehearse drain and rollback only inside the lab. Defer the second GPU and true parallel performance tests to Phase 8.

### 4. Pepper controls

**Sol.** Add a compact indicator and expandable shared queue. Show friendly names, job/client, progress, waiting reason and last update. Keep normal client progress intact. Standard users can pause/resume their own worker and retry failed work. Enforce Advanced priority and queued reassignment in the command handler. Do not silently interrupt an active render. Show unavailable and stale states distinctly.

**Development gate on A.** Inspect two isolated running Pepper instances or profiles on A, each paired with its own worker. Verify command acknowledgements, duplicate clicks, offline handling, existing Send for review, compact layout and operation with Pepper closed. Revert by hiding the new panel and disabling commands.

### 5. Shared thumbnail projects and editing handover

**Lead model.** Introduce a storage adapter in the Python service. Save immutable revisions with parent revision, project ID, schema, editor/session, ordered guests, companies, portrait settings, layer ranks, visibility, positioning, source revisions, descriptions, templates, transcript segments, sponsorship, completion, FINAL links and all other existing metadata. Store headshots and retained audio by content hash. Resolve local URLs at read time. Preserve legacy single-guest projects and multi-company updates.

Use synthetic databases and assets for development. Rehearse a consistent SQLite backup, asset inventory, missing-reference report, migration to a separate namespace and a short write freeze for reconciliation. Compare IDs, row counts, hashes, timestamps and representative rendered outputs. Leave the original database and media intact.

First editor receives an edit lease. Others open read-only and can request handover. On acceptance save pending changes, release ownership, acquire a new generation and reload the latest revision. On crash require safe expiry and exclusion. Check token and expected parent revision on every mutation, including autosave, headshot replacement, linking, deletion, completion, sheet sync and FINAL publication. Reject stale writes with a recoverable conflict. Retain local drafts separately and never silently overwrite them.

**Development gate on A.** Run two isolated generator UIs and APIs with separate local stores. Edit in Dev A, open in Simulated B, request handover, save in Simulated B, reject Dev A's stale save, then restart Simulated B with the Dev A processes stopped. Verify project search, media playback, exports and rebuild from an empty local index. Before rolling back, preserve or replay all post-migration changes and verify parity. Never revert blindly to an older database.

### 6. Automatic ingestion and OpenAI processing

**Sol, with lead review of paid requests.** Run two isolated development scanners on A using test triggers. Keep live ingestion schedules unchanged. Replace single-host assumptions in `tryAcquireRunLock`, fingerprint compaction, cleanup and API resolution. Keep verified cutoff configuration, stable file checks and the EXHIBITOR, HUDDLE and PRODUCT allowlist for thumbnail ingestion and transcription only. Preserve `processed_fingerprints.txt` and project mapping. Coordinate with approval renames and moves.

Checkpoint discovery, extraction, project creation, transcription, description and final save separately. Before each external request persist its input hash, attempt and intent. Persist the response before subsequent steps. If a PC dies after submission with no durable response, mark the outcome uncertain and require reconciliation or an informed retry. Do not promise exactly-once billing. Never overwrite a human edit with delayed automation. Keep keys local to each machine.

**Development gate on A.** Use a counting mock API. Two scanners yield one project and one request per successful step. Test crashes before and after submission, failed responses, duplicate notifications, edited projects and ineligible inputs. Recovery never silently repeats an uncertain charge. Rehearse rollback to one simulated scheduler only after reconciling outstanding attempts.

### 7. Installation and upgrades

**Simplified setup, 16 December 2026.** The user requested one-launcher setup for B, which currently has only Pepper. Package the native Windows worker and generator with private Python/dependencies, Node, FFmpeg and self-contained .NET. No separate runtime installation, administrator access, PATH change or Docker installation is required for the native test runtime. Check NAS access, actual NVENC, fonts and existing Pepper/WebView2. Keep the original Docker mount diagnostic and Phase 1 final review as separate outstanding evidence gates; omitting Docker from normal setup does not close them or authorise production cutover. Start the isolated app and provide a dedicated Start menu shortcut. Updates must drain only their own development instance, retain identity and shared revisions, and preserve pause/drain choices.

**First physical PC B work.** Prepare the installer and preflight on A first. Then guide the editor through B's isolated setup. Verify Docker with a local Linux engine, Compose, the test image, NAS volume access and both mount aliases. Use the [deferred pair 07 instructions](RENDER_POOL_PROGRESS.md#phase-7-deferred-docker-check) to finish the outstanding Phase 1 checks without rerunning the Windows suite. Require both receipts and the final audit before closing Phase 1. Keep real credentials out of shared files. Do not change live services.

**Sol.** Package repeatable setup on both PCs. Check GPU encoder, FFmpeg, NAS identity and permissions, mounts, disk space, local API health, notification helpers, startup and matching versions. Bind local services to loopback unless a separately reviewed requirement calls for LAN access. Restrict browser origins. Keep credentials out of shared files and logs. Verify whether the chosen runtime starts before sign-in or only after user login. Closing Pepper must not stop it.

**Physical gate.** Verify both machines under the intended accounts, including independent startup after separate planned reboots when safe for production. Upgrade one development package, reject incompatible writes and rehearse reverting the package while preserving shared data. Confirm GPU and NAS permissions on both PCs before Phase 8.

### 8. Two-PC acceptance and release

**Lead model.** Run the full workflow on isolated fixtures with A only, B only and both online. Repeat with one PC exporting, both exporting, a paused worker, interrupted NAS access and a worker returning with stale state. Compare single and concurrent approval duration, NAS throughput, editing responsiveness, memory and GPU load. Verify valid media, project counts, handovers and request counts.

**Physical gate.** Repeat the deferred Phase 2–6 checks across real machines. Verify load balancing, Adobe export detection on each PC, simultaneous GPU renders, interrupted publication, stale-worker fencing, cross-client visibility, controls in both running Pepper instances, edit handover, independent generator restart and duplicate prevention with two scanners and the counting API. Record timings and failures for each machine. Test either PC absent under safe conditions without disrupting office networking. Failures block release. A simulator pass cannot substitute for this evidence.

Record evidence and review the diff before production cutover. Stop for explicit user approval before executing any live step. Back up both local stores and shared records, drain old jobs, stop overlapping legacy schedules, enable one worker then the second, and monitor a controlled pilot. If duplication, corruption, unexplained paid requests or unacceptable editing slowdown occurs, stop new claims, preserve evidence and use the phase rollback procedures.

## Regression commands

Run from the named repository, with local test stores and mock external services. Inspect tests before running against a changed checkout. Existing tests are a baseline, not proof of cross-PC safety.

| Repository | Commands |
| --- | --- |
| project-sorter | `npm run build` and `cargo test --manifest-path src-tauri/Cargo.toml --lib` |
| approval-flow | `node --check approval-watcher.mjs`, `node --check approval-review-renderer.mjs`, `python test-identity-flow.py` |
| thumbnail_decoupled | `python -m unittest discover -s tests`, then in `frontend` run `node --test tests/*.test.mjs` and `npm run build` |
| n8n-1 | `node --check automation/n8n-thumbnail-ingest.mjs` and `node automation/test-thumbnail-identity.mjs` |

Keep the [tracker](RENDER_POOL_PROGRESS.md) current. A successful build, a single-PC simulation and a two-PC NAS test are three different pieces of evidence.
