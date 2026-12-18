# Pepper approval render pool through Publish

**Current brief, 17 December 2026.** Prepare a disabled, approval-only update in normal Pepper. This supersedes earlier installation instructions. Keep the 0.7.5 test app separate. The Phase 1 Docker diagnostic remains open independently. Reboots and post-sign-in checks are deferred. No thumbnails, ingestion, watcher changes or cutover.

1. Keep the ordinary installer identity, app data and updater public key. Ship only on explicit push approval after publisher provisioning, public distribution review and package checks. Verify the published version, direct URLs and signatures before updating one idle PC at a time.
2. Confirm settings, separate stable worker IDs, packaged hashes and existing approval automation on each PC. No automatic workers or shared queue access. Use the prior verified installer if needed.
3. Phase 8 requires separate approval. Exercise the isolated two-PC queue, real Adobe signals, failover, NAS interruption, throughput, manual review and clean Publish. Build and test a production workspace adapter and queue UI in isolation. Require a further signed release and explicit cutover decision before any live writer change. Preserve the old watcher and rollback path.

Earlier briefs and phase instructions below are historical wherever they conflict with this scope.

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

Two Windows editing PCs share approval work over the existing NAS. Either can process exports while the other is closed. Pepper opens at sign-in and owns its local approval processes. The current release ends when Pepper publishes the clean source to `04_FINAL`. Existing thumbnail automation continues independently.

No new hardware, NAS application installation, permanent coordinator PC or public endpoint is assumed. Both PCs have installation and NAS read/write access. NAS administrator access is unknown. Verify actual permissions under each signed-in Windows account.

### Decisions agreed with the editors

| Area | Behaviour |
| --- | --- |
| Approval scheduling | One active approval per PC. Prefer the less busy eligible PC. Alternate when equally busy. Different videos can run in parallel. Each video stays on one PC for the whole attempt. |
| Adobe exports | Finish an approval already running. Hold new approvals on that PC while Premiere or Media Encoder exports. An open editing application alone does not mean an export is running. |
| Pepper | A compact indicator opens the shared queue and both machines' status. Editors can pause their own PC and retry failed jobs. Priority and reassignment belong in Advanced. |
| Generator (deferred) | Each PC runs its own local UI and API. Share saved projects and assets on the NAS. The first editor holds editing control. The other can view and request handover. |
| Thumbnail automation (deferred) | Either PC can pick up new work. Only one owner may submit a given transcription or generation step. Keep OpenAI transcription. Exclude OpenCut. |
| Existing workflows | Preserve approval naming, version history, explicit identity refresh, clean exports and Pepper's Send for review flow. Keep automatic Frame.io uploads disabled. |

The mechanisms, timeouts and layout below are proposed defaults. Validate them in the pilot. Taskmaster, unrelated n8n workflows and remote access are outside this release.

## System boundaries

Pepper owns the approval worker and renderer. The NAS holds coordination records, approval history and media. The generator and n8n are separate downstream systems. Their entries below are historical reference only for this phase.

| Working directory under C:\Coding | Starting points |
| --- | --- |
| project-sorter | `src-tauri/src/lib.rs` for `scan_approval_progress`, identity refresh and Tauri commands. Reuse `src-tauri/src/computer_names.rs` and `.pepper/computer-names.json` for display names. UI in `src/App.tsx`, `src/App.css` and components. |
| approval-flow | `approval-watcher.mjs` already checks stability, locks an exports directory, rechecks state and stages publication. Inspect `approval-review-renderer.mjs`, `docker-compose.yml` and `test-identity-flow.py`. Check whether this folder is versioned before editing. |
| thumbnail_decoupled | `services/project.py`, `services/identity.py`, `api.py`, `frontend/src/App.tsx`, `api.ts`, `idb.ts`, `identity.ts`, `render.ts` and `lowerThird.ts`. Inspect actual deployed mounts as well as source. |
| n8n-1 | Read `AGENTS.md`. Inspect `docker-compose.yml`, `automation/n8n-thumbnail-ingest.mjs`, its cutoff files and `automation/test-thumbnail-identity.mjs`. Use pnpm for package operations. |

Current services resolve the same NAS through different paths, including `/production` and `/mnt/production`. Read the actual mounts and verify both resolve a common test sentinel. Use only PC A's isolated test mounts in Phases 2–6. For native approvals verify direct Windows NAS access. Keep the old Docker diagnostic separate from the installer. Keep machine-specific paths, credentials and API base URLs out of shared records.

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

**Development gate on A.** Inspect two isolated running Pepper instances or profiles on A, each paired with its own worker. Verify command acknowledgements, duplicate clicks, offline handling, existing Send for review, compact layout and operation while minimised. Revert by hiding the new panel and disabling commands.

### 5. Deferred workstream - shared thumbnail projects and editing handover

**Lead model.** Introduce a storage adapter in the Python service. Save immutable revisions with parent revision, project ID, schema, editor/session, ordered guests, companies, portrait settings, layer ranks, visibility, positioning, source revisions, descriptions, templates, transcript segments, sponsorship, completion, FINAL links and all other existing metadata. Store headshots and retained audio by content hash. Resolve local URLs at read time. Preserve legacy single-guest projects and multi-company updates.

Use synthetic databases and assets for development. Rehearse a consistent SQLite backup, asset inventory, missing-reference report, migration to a separate namespace and a short write freeze for reconciliation. Compare IDs, row counts, hashes, timestamps and representative rendered outputs. Leave the original database and media intact.

First editor receives an edit lease. Others open read-only and can request handover. On acceptance save pending changes, release ownership, acquire a new generation and reload the latest revision. On crash require safe expiry and exclusion. Check token and expected parent revision on every mutation, including autosave, headshot replacement, linking, deletion, completion, sheet sync and FINAL publication. Reject stale writes with a recoverable conflict. Retain local drafts separately and never silently overwrite them.

**Development gate on A.** Run two isolated generator UIs and APIs with separate local stores. Edit in Dev A, open in Simulated B, request handover, save in Simulated B, reject Dev A's stale save, then restart Simulated B with the Dev A processes stopped. Verify project search, media playback, exports and rebuild from an empty local index. Before rolling back, preserve or replay all post-migration changes and verify parity. Never revert blindly to an older database.

### 6. Deferred workstream - Automatic ingestion and OpenAI processing

**Sol, with lead review of paid requests.** Run two isolated development scanners on A using test triggers. Keep live ingestion schedules unchanged. Replace single-host assumptions in `tryAcquireRunLock`, fingerprint compaction, cleanup and API resolution. Keep verified cutoff configuration, stable file checks and the EXHIBITOR, HUDDLE and PRODUCT allowlist for thumbnail ingestion and transcription only. Preserve `processed_fingerprints.txt` and project mapping. Coordinate with approval renames and moves.

Checkpoint discovery, extraction, project creation, transcription, description and final save separately. Before each external request persist its input hash, attempt and intent. Persist the response before subsequent steps. If a PC dies after submission with no durable response, mark the outcome uncertain and require reconciliation or an informed retry. Do not promise exactly-once billing. Never overwrite a human edit with delayed automation. Keep keys local to each machine.

**Development gate on A.** Use a counting mock API. Two scanners yield one project and one request per successful step. Test crashes before and after submission, failed responses, duplicate notifications, edited projects and ineligible inputs. Recovery never silently repeats an uncertain charge. Rehearse rollback to one simulated scheduler only after reconciling outstanding attempts.

### 7. Pepper approvals through Publish

**Astra owns this phase. Start on PC A.** The 17 December 2026 decision replaces the combined installer target. Deliver one Pepper install and one Pepper update covering approval discovery, scheduling, rendering and review through the existing Publish action. Preserve the previous package for comparison. Do not send B the current Simple launcher, which still starts the test generator.

#### Scope and handoff

| Stage | Required behaviour |
| --- | --- |
| Collect, organise and edit | Preserve the existing Pepper workflow, client identity, notes, clips and export folders. Premiere and Media Encoder remain the editors' export tools. |
| Export detection | Pepper discovers eligible MP4s in `03_EXPORTS` on launch and while open. Preserve age, cutoff, stability, Adobe intermediate, media validity, FINAL exclusion and explicit refresh rules. Approvals remain available to every client type. |
| Render and recover | Reuse Phases 2-4 for two-PC ownership, one active approval per PC, Adobe/load gating, progress, pause, retry, priority and recovery. Preserve names, version increments, client branding, watermark, timecode, 1080p, audio, NVENC and CPU fallback. Verify outputs before promotion. |
| Review | Keep clean source bytes in PENDING, earlier versions and sidecars in their existing history, compatible progress markers and `_state/approval-watcher.json` records. Preserve manual Frame.io Send for review, links, version stacks and retries. Use mocks in development. Never upload automatically. |
| Publish | Only the editor's existing Publish action promotes the selected clean source to `04_FINAL`. Preserve exact naming, collision/archive rules, clips, progress, close warnings and unpublish. Make no changes to downstream file discovery or timing. Stop Pepper's approval responsibility at this filesystem handoff. |

**Leave thumbnails alone.** Preserve the live n8n schedule, final-audio ingestion, thumbnail API and web app, browser helper, Docker volumes, credentials, Google Sheets, OpenAI, databases and retained media. Do not start a second scanner or invoke a webhook from Publish. Do not change the thumbnail repositories, migrate data, remove n8n or shut down Docker. Keep Phases 5 and 6 for a separate future request. Taskmaster and unrelated automation remain out of scope.

#### Implementation order

1. **Reconcile source.** Work in `C:\Coding\pepper-render-pool-dev`. Check worktree status and compare with current `project-sorter` main before integrating. Preserve newer identity, ingest, computer-name, notes and Publish changes. Keep unrelated edits and previous evidence intact. Read Phase 3, Phase 4 and Phase 7 evidence and inspect the current portable bootstrap before changing it.
2. **Own the renderer in Pepper.** Verify the copied `tools/render-pool/renderer.mjs` against the reviewed SHA-256 `bd32e05bec0a59ef90b9159a3e24c0f50cfd432263f1724e525546e22a69609d`. Track the reviewed bytes and preserve line endings. Change the simulator and package builder to consume Pepper's copy. Inspect `approval.mjs`, `ApprovalFiles.cs`, `ApprovalWorker.cs`, `RenderChildren.cs` and the legacy watcher for parity. A clean build must not read sibling repositories. Keep legacy rollback comparisons separate. The two copied ingestion cutoff files belong to deferred thumbnail work and must stay out of the approval package.
3. **Make Pepper the owner.** Start one private worker for the selected profile from Pepper. Package the worker, renderer, scripts, verified Node, FFmpeg, FFprobe and required runtime files and notices as application resources. Use absolute bundled paths. Reuse Pepper's FFprobe where compatible. Private child processes are acceptable. No independent Windows service, scheduled watcher, external supervisor, Docker, n8n, generator API, Python installation, global PATH changes or developer checkout may be required for approvals. Keep setup, preflight, startup and health checks independent of generator availability. Preserve the combined rehearsal tools separately.
4. **Tie lifetime to the desktop.** Use one per-user Start shortcut and launch Pepper after sign-in. Handle NAS readiness with bounded retries and visible status. Prevent duplicate launches. Minimise keeps work running. Closing while busy offers to finish the current approval and exit, or cancel close. Stop new claims during drain and exit all owned children afterwards. Recover safely on crash or restart without changing an intentional pause. With both copies closed, leave new work for the next launch. Test updates and rollback without creating a second Startup entry.
5. **Use Pepper's signed updater.** Prepare the Tauri resource configuration and `.github/workflows/publish.yml` changes in the development worktree. Pin build inputs, verify hashes and inventory, and build from a clean Pepper-only checkout. The existing release trigger is a push to `main` or manual dispatch. Include the worker and renderer in the same versioned signed Windows installer as Pepper. No separate NAS update step or thumbnail repository checkout. Preserve machine identity, settings, queue history and shared data across upgrades. Refuse incompatible writers. Exercise an isolated candidate and rollback without production signing keys, publishing a release, pushing to main or changing the live feed. Record any CI-only checks still pending.
6. **Plan the eventual switch only.** Rehearse on fixtures how to drain the legacy approval watcher, reconcile pending candidates, status database, watcher JSON, staged outputs and sidecars, then activate Pepper discovery. Prove rollback to a single legacy discovery path with no duplicate renders. Never have the old watcher and Pepper claim the same live exports. Preserve old files, container, database and shared NAS volume. Any live transition requires separate explicit approval.

#### Evidence required

- **A first.** Run frontend, Rust, worker and approval regression tests. Install the actual candidate under an isolated Windows profile with developer paths hidden and no access to Docker, n8n, thumbnail API or sibling source trees. Keep live containers running. Verify packaged executable paths, GPU render and forced CPU fallback, output decode, hashes, progress, identity refresh, version history and exactly one clean Publish on synthetic media outside live scan roots. Verify no premature FINAL, external calls, generator launch or lingering workers. Inspect the running Pepper UI.
- **Lifecycle and failures.** Test idle close, active close and cancel, minimise, duplicate launches, deliberate crash, offline NAS, restart, startup shortcut, two simulated workers racing one export, interruption at publication and source moves, update during a render, incompatible versions and rollback. Distinguish simulated evidence from actual hardware and CI results.
- **Then B.** Only after the A candidate passes, provide one verified isolated Pepper installer for a PC with Pepper, NAS access and the GPU driver. Record the exact build hash, both machine receipts, matching versions, independent sign-in after safe separate reboots, GPU and share permissions, physical update and rollback. No Docker install for approval tests. Keep pair 07 immutable and the [separate historical Docker check](RENDER_POOL_PROGRESS.md#phase-7-deferred-docker-check) open for explicit review. Do not infer Phase 1 sign-off from a native pass.
- Update both tracker copies and the isolated runbook with evidence, blockers and the next handoff. Stop before Phase 8. No production release or cutover.

### 8. Two-PC approval acceptance and release

After Phase 7 and Phase 1 review, on explicit request run the approval workflow through Publish using isolated fixtures on A alone, B alone and both together. Verify real Adobe signals, load balancing, simultaneous GPU renders, offline and stale workers, interrupted NAS publication, cross-PC visibility, both Pepper interfaces, clean source hashes, exact output versions and rollback. Record throughput, editing responsiveness and machine-specific results. Do not run thumbnail acceptance as part of this phase.

Review the diff, update evidence and obtain explicit user approval before any live change. The only retirement candidate here is the legacy approval watcher after its replacement is verified. Keep the existing post-Publish stack operating independently.

## Regression commands

For Phase 7 run Pepper checks in the development worktree. Other repositories below are historical reference only. Run from the named repository, with local test stores and mock external services. Inspect tests before running against a changed checkout. Existing tests are a baseline, not proof of cross-PC safety.

| Repository | Commands |
| --- | --- |
| pepper-render-pool-dev | `npm run build`, `cargo test --manifest-path src-tauri/Cargo.toml --lib --features render-pool-dev`, `node --check tools/render-pool/renderer.mjs` and the isolated worker and approval suites |
| approval-flow | `node --check approval-watcher.mjs`, `node --check approval-review-renderer.mjs`, `python test-identity-flow.py` |
| thumbnail_decoupled | `python -m unittest discover -s tests`, then in `frontend` run `node --test tests/*.test.mjs` and `npm run build` |
| n8n-1 | `node --check automation/n8n-thumbnail-ingest.mjs` and `node automation/test-thumbnail-identity.mjs` |

Keep the [tracker](RENDER_POOL_PROGRESS.md) current. A successful build, a single-PC simulation and a two-PC NAS test are three different pieces of evidence.
