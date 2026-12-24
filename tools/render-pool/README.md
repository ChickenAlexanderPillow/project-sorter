# Pepper approval delivery

Normal Pepper manages one hidden Windows worker for the saved workspace ending
in `The Huddle\Production`. Mapped and UNC paths resolve to the same share when
configured that way on both PCs. The installer retains com.project.sorter, the
normal updater key, per-user location and application data. Pepper verifies the
private resources before launch. Closing Pepper closes the command pipe and
waits for active work. No service, port, extra launcher or Startup entry is
required. Keep Pepper running on each participating PC.

### Desktop development uses this PC's live worker

Close installed Pepper and wait for its worker to finish. Run `npm run tauri dev` (also available as `npm run dev:pool`)
from the repository root. The first launch builds and checks the worker. Later
launches reuse it while the worker inputs, checks, manifest and packaged files
match the verified hashes in `src-tauri/target/pepper-dev-worker.json`. Remove
that file to force a fresh build and check. Release packaging is independent.
Dev opens
with the production identity, settings and **live NAS queue**. Real jobs can be
claimed and published. The existing thumbnail opt-in also applies. Frontend
hot reload stays enabled. Restart for Rust or worker edits. Close dev and
wait for the worker to finish before reopening installed Pepper.

## What the update does

The worker stores a random ID under the app's local data directory and holds
exclusive local and shared registration handles. It initializes only metadata
under `.pepper/render-pool/v1` on first use. Sessions and queue decisions are
journalled. Five-second samples replace per-worker files. Pepper opens replaceable
records exclusively to avoid reusing stale SMB handles. Each computer shows
its own GPU load and the encoder load of all connected computers. A new session must
observe a changing peer heartbeat. Offline workers lose eligibility after three
missed beats. Active, unpaused workers can discover and queue stable exports
even while Adobe is busy. Adobe encoding or uncertain Adobe activity, incomplete
metrics and low memory block new renders on that PC. With Premiere or Media
Encoder open, Pepper infers idle after ten consecutive seconds of zero sampled
GPU encoder use, low Adobe CPU use and minimal Adobe writes. This is a heuristic.
Pause the worker for guaranteed exclusion during edits or exports.
NVIDIA encoder readings require a functioning
driver and nvidia-smi. No additional user-installed runtime is needed.

Advanced > Render pool shows availability, activity and controls. Confirm changes
with the existing Advanced password. Disabled is the initial shared state.
Registration and telemetry continue. No approval discovery, claim or render runs
until the operator hands over the watcher and activates. A missing or invalid
control file in an initialized pool blocks work. Never repair this by deleting
the pool directory. A valid active handover persists across launch and updates.
No further release is needed just to activate.

## Release and both-PC checks

1. Get explicit approval before pushing or publishing. Pushing main triggers the
   workflow and successful verification publishes the draft automatically.
   Check the next workflow run number against the current live release.
2. Review main protection, required reviews and the protected signing environment
   before making any signing material available. Complete the release gates below.
   Confirm FFmpeg and FFprobe 7.1.1 essentials provenance against the two pinned
   hashes. An upstream commit alone does not establish the build inputs.
3. Verify the published updater feed, both Windows URLs, detached signature,
   installer contents, application and extracted worker hashes. Record the installer
   and resource SHA-256 hashes. Retain the previous known-good installer and feed.
4. Update one idle PC through Settings > General > Check for updates, then the
   other. Confirm the same installation path and version, existing settings,
   workspace, credentials and manual review/Publish controls. Compare resource
   hashes and distinct persistent IDs. Close and reopen each app to check
   identity and a single worker. Do not remove previous shortcuts. Keep the
   separate Approval Test installation and all of its data isolated.
5. Both machines must show Disabled and the same two current computers. Verify
   updates to the other machine's status and pause/resume. The original watcher
   must still be running. Stop the rollout on unexpected discovery or a mismatched
   root. A local workspace is labelled separately in Integrations.

## Physical Phase 8 before live cutover

Use isolated app identities and a separate NAS test share with a workspace
ending in the same two directory names. Keep the real production root out of
both test configurations. Test a synthetic export on each GPU, Premiere and
Media Encoder export activity, an unavailable GPU, contention, real SMB loss
and reconnect, app exit and a killed owner during rendering and publication.
Verify independent CPU, encoder and RAM values, monotonic generation, no
duplicate owners, source hashes before and after, versioning, click-through
review, clean Publish, drain and rollback. Measure the effect on editing.
Use isolated receipts and a test watcher only. Record any missed cases.
Reboots and post-login behaviour remain deferred. This phase requires its own
physical acceptance and does not authorise production changes.

## Later cutover, only after separate explicit authorisation

The approval-flow Compose service `approval-watcher` runs container
`approval-flow-watcher` with restart policy unless-stopped. Its polling loop
finds exports, checks stability, takes an exclusive per-export lock, normalises
versions, invokes approval-review-renderer.mjs and publishes reviews and pending
sources. It maintains _state/approval-watcher.json and a local SQLite status
database. Frame.io mode is disabled. Pepper retains manual Send for review and
Publish. Leave n8n, thumbnail API/web, ingestion, transcription, NAS mounts,
credentials and unrelated schedules alone. The pool writes compatible export
state, not the watcher's private SQLite dashboard.

1. Verify the watcher host and mounted share against both Pepper roots. Check
   other hosts and startup tasks for a second writer. Back up settings, state,
   queue and the watcher deployment. Restrict the handover directory against
   creation, replacement and deletion by ordinary editor accounts, including
   inherited parent deletion rights. Give editors read access to the receipt
   and the required queue and media permissions. Restrict all pool metadata
   to trusted accounts. The shared Advanced password is an application control.
   Anyone with unrestricted NAS write access can circumvent file-based controls.
2. Freeze new exports and manual changes. Wait for the existing watcher to
   finish all active work. Check status, logs, progress files and export locks.
   Reconcile unfinished output first. In a separately authorised maintenance
   window suspend automatic redeployment of this service, set its restart
   policy to no and stop only this container. Keep its deployment intact.
3. On the verified Docker host run the following from the reviewed release
   checkout as the handover administrator. Substitute the confirmed workspace.
   This helper never stops a service. It requires an exited watcher with restart
   disabled, checks for competitors and locks, and records a ticket for this
   disabled generation. Verify other hosts independently.

   ```powershell
   .\tools\render-pool\confirm-handover.ps1 -WorkspaceRoot $VerifiedWorkspaceRoot
   ```

4. Confirm both workers are ready. In Settings > Advanced unlock Advanced mode,
   choose Render pool > Activate, enter the Advanced password and confirm
   within 15 minutes of the receipt. Check both views. Competing changes use
   an exclusive gate and expected revision. No online count alone activates it.
   After activation keep the receipt and watcher stop in place. The receipt is
   an operator attestation, not continual Docker monitoring. Per-export
   exclusive-create locks also exclude the legacy writer.
5. Pilot one approved export. Verify exactly one review, watermark, timecode,
   manifest, pending source hash and version history before lifting the freeze.
   Stop on any unexpected side effect or editing slowdown.

## Emergency stop and return to the watcher

1. Freeze incoming work. Select Deactivate and confirm. Draining stops discovery
   and queued work. A ready PC can recover an interrupted claim after the
   original owner loses its locks. Check all machines. Do not start
   the watcher on a timeout, stale peer or lost share. If urgent and the UI
   is inaccessible, the authorised administrator can revoke the current receipt
   to interrupt work. Preserve partial state and keep the watcher stopped.
2. Resolve any interrupted claim under exclusive pool ownership. If necessary
   restore connectivity and the same receipt after rechecking watcher exclusion,
   then allow a ready PC to finish recovery while draining. Resume permits new claims.
   Inspect failed or held jobs and any partially published moves. Retry a failed
   render only with its clean source intact. Do not delete locks or journals.
3. Choose Finish disabling and confirm. It rejects outstanding claims and
   incomplete publication plans, retires unstarted jobs and rotates the ticket.
   Confirm Disabled on both PCs and control.json, no writers, no pending moves
   or locks, intact pending sources, review hashes and watcher version state.
   If cutover was abandoned before activation, invalidate the unused receipt
   under exclusive control before restarting the watcher.
4. Only after a separate rollback decision restore the original restart policy
   and start the same watcher with its prior mount and state. Check that it
   skips completed work, then verify one new version before reopening exports.
   Rolling back the executable alone cannot transfer ownership.

## Release gates

Use a hosted Windows runner on protected main with the pepper-signing environment
restricted to main and a reviewed job. Keep the existing Tauri updater secrets,
embedded public key and feed. The updater verifies the installer signature.
Pepper and its worker do not require a Windows publisher certificate or changes
to editor trust stores. Windows may show an unknown publisher for manual installs.
Never commit signing keys. Validate corresponding source access for the exact
FFmpeg and FFprobe builds including dependencies and build scripts before public
distribution. Pin and review replacement runtimes before changing inputs.sha256.

The workflow packages private resources with SDK 8.0.301 and verifies the
extracted draft, installer, worker, Tauri signature and manifest. Review a failed
draft before retrying. After publication verify the unchanged latest.json endpoint
and both Windows entries against the downloadable installer and detached signature.
Use verify-updater.cjs from the repository root with installer and manifest paths.

## Application rollback after writer handback

Before updating each idle PC, record its version and worker ID if present. Save
the matching old installer and latest.json and verify them with verify-updater.cjs.
If a regression appears, pause the second rollout. Close Pepper after work finishes,
run that saved installer in the same Windows account and keep all application data.
If Windows blocks downgrade, use a higher-numbered signed corrective build from
the previous known-good source through the reviewed workflow. Decline the faulty
offer until corrected. Check the version, workspace, integrations and manual
Publish state. Leave the watcher and shared files alone throughout.
