# Render pool implementation tracker

[Implementation plan](RENDER_POOL_PLAN.md) · Updated 17 December 2026

## Permanent parallel-development rules

Every session and model must develop alongside production and keep existing functionality operational and unaffected. These restrictions take precedence over later phase prompts and release procedures.

- Do not modify, restart, rebuild or replace running production containers or services. Do not change live automation schedules, production databases, credentials, approval processing records or client media.
- Use isolated development directories, separate ports and state, and synthetic test media. Prefer separate worktrees and isolated Docker Compose projects where practical. Preserve all existing uncommitted work.
- Keep new functionality disabled by default in production and preserve the original architecture for rollback. Require explicit user approval before switching over or making any live change.
- Work on one phase only. Never close Phase 1 on local simulations or automatically start Phase 2.
- **PC A only through Phase 6.** Use Dev A and Simulated B on this computer. Do not ask the editor to install, launch or check anything on physical B until Phase 7. Record simulations and physical evidence separately. These instructions supersede earlier session log entries.

**Previous scope** - **Phase 7 redirected to approvals only.** The [previous combined test package](../pepper-render-pool-dev/tools/render-pool/phase7-evidence.json) passed install, sign-in shortcut and desktop lifecycle tests on A. It still depends on a Python supervisor and includes the test generator. That evidence does not verify the new approval-only package.

**Original brief** - [Give Astra this prompt](#astra-implementation-prompt) to implement [Phase 7](RENDER_POOL_PLAN.md#7-pepper-approvals-through-publish) on A. Hold B installation until the replacement passes. The existing Simple launcher and earlier README installation instructions apply to the combined rehearsal only.

**Current state** - Approval Test 0.7.5 passed physical A and B checks, including B NVENC, shared visibility and rollback to 0.7.4 then restoration. All five reviews survived. Both reboots and post-sign-in behaviour are deferred. The historical Phase 1 Docker check is independent. Normal Pepper is unchanged. Release preparation only, with a separate approval required for push and another for live cutover.

## Phase board

| Phase | Owner | Status | Evidence required to close |
| --- | --- | --- | --- |
| 1. NAS protocol | Lead model | Windows verified · open until Phase 7 | Preserve pair 07. Complete B’s Docker check and final audit in Phase 7 |
| 2. Worker and queue | Sol | Verified on PC A | Local and one-client NAS suites passed. Physical load, Adobe and failover checks remain in Phases 7–8 |
| 3. Approval integration | Lead model | Verified on PC A | Local and one-client NAS suites passed with real rendering, crash recovery, source checks and rollback |
| 4. Pepper controls | Sol | Verified on PC A | Two running profiles, standard commands, worker-side Advanced permissions, review confirmation, background completion and rollback |
| 5. Shared thumbnail projects | Lead model | Verified on PC A, deferred | Both suites passed migration, handover, stale writes, cold recovery, playback, publication and restore |
| 6. Ingestion and OpenAI | Sol + lead review | Verified on PC A, deferred | Local and one-client NAS counting mocks, request checkpoints, crash recovery, informed retry, edit protection and single-scanner rollback passed |
| 7. Approval delivery | Release preparation | Physical test passed, reboots deferred | Publisher, hosted build and update verification |
| 8. Acceptance | Separate authorisation | Pending | Two-PC acceptance, rollback and explicit cutover approval |

For Phases 2–6 use **Verified on PC A** after the development gate passes. This allows the next phase to start on request. Log the exact simulated scenarios, measured results and outstanding physical checks. Keep **Verified on both PCs** and **Released** separate.

## Phase 7 deferred Docker check

Preserve run `a2e0b988db464471adf684e04d8ae873` and build `c8f03985e93884491654b6afd3409f30bbc8182ff57a8926c636918815e849f0`. Do not rebuild the pinned probe or relaunch either Windows role. This legacy diagnostic remains open for review. Do not install Docker on B for the native approval candidate. Installing Docker alone does not provide NAS access.

Once B has a local Linux Docker engine with Compose, the local `alpine:latest` image and the existing Vault volume mapping expected by the pinned probe, run **Check-B-Docker-a2e0b9.cmd** on B from `\\NASPLUS\Vault\.pepper-render-pool-lab-v1`. This checks only the run subdirectory at `/production` and `/mnt/production`. If B needs an equivalent isolated development volume, adapt and verify the mount-only check separately without changing production configuration or copying credentials. Verify the same sentinel, return nonces and Windows-held handle denial.

After the B receipt appears, rerun these read-only audits from `C:\Coding\pepper-render-pool-dev\tools\render-pool-probe` on A, refresh the evidence file and both tracker copies, and close Phase 1 only if both mount receipts and the full review pass. Record the outcome in the Phase 7 handoff.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Review.ps1 -Run a2e0b988db464471adf684e04d8ae873
python -B .\check_evidence.py pair a2e0b988db464471adf684e04d8ae873
```

## Phase 8 physical acceptance checklist

- Repeat scheduling and load tests with both real GPUs, including Adobe export detection, stale telemetry and independent worker loss.
- Race synthetic approvals across PCs and check cross-client visibility, publication, recovery and source hashes. Compare actual parallel throughput and editing responsiveness.
- Verify both Pepper interfaces, manual review with mocked Frame.io, exact clean Publish output and no duplicate handling across restart. Keep thumbnail acceptance deferred.

## Start a new conversation

### Astra implementation prompt

Open a new Astra chat in `C:\Coding\pepper-render-pool-dev` and paste this prompt.

> Implement Phase 7 only, following the 17 December approval-only scope in RENDER_POOL_PLAN.md and RENDER_POOL_PROGRESS.md. Read both first, inspect worktrees and instructions, and preserve unrelated changes. Bundle approval detection, worker, renderer and dependencies in Pepper through the existing Publish action. Keep manual Frame.io review and exact clean 04_FINAL output. Use Pepper's Windows sign-in lifecycle and prepare its signed GitHub Actions update path. Leave thumbnails, n8n, live Docker services, schedules, media and credentials untouched. Start with isolated PC A fixtures and test the actual packaged app without external services. The previous combined Simple installer is superseded. Only hand off a verified approval-only candidate to B. Record evidence and outstanding physical checks in both trackers. Do not deploy, push, close Phase 1 or begin Phase 8.

### Independent review prompt

> Review the current phase against RENDER_POOL_PLAN.md and the evidence in RENDER_POOL_PROGRESS.md. Inspect the actual diff and tests. Look for stale ownership, duplicate renders or charges, partial publication, lost edits, path escapes, credential exposure, migration gaps and unsafe rollback. Report concrete findings with file references and distinguish local test results from physical two-PC evidence. Do not deploy.

## Decisions to carry forward

- Both matching PCs can operate alone with the NAS online. No permanent primary or required NAS application.
- Deferred thumbnail design only. The generator runs locally on both. A single active editor controls each shared project. The other requests handover.
- Approvals favour lower load and alternate on ties. Finish a current approval when an Adobe export starts. Hold new work on that PC. Minimising keeps processing active. On close, finish active work and stop owned processes. Pepper opens at sign-in.
- Both editors see the shared queue. Pause own worker and retry failures are standard. Priority and reassignment are Advanced.
- Keep Frame.io in the existing manual review workflow. Leave live thumbnail transcription and generation alone.
- Preserve current thumbnail behaviour, including guest-specific visibility, independent positioning, front-to-back sidebar order and matching lower-third credits.

## Evidence still needed

| Item | State |
| --- | --- |
| Common isolated NAS test directory and sentinel verified on A and B | Both Windows clients and A’s two Docker aliases verified. B’s Docker check awaits installation |
| Pepper sign-in, GPU and Windows share permissions after reboot | Phase 7 on both PCs. Docker is separate |
| Exclusive ownership and stale-writer protection on the real share | Verified on the two Windows clients in pair 07. Injected outage and actual child kills |
| Adobe export detection during actual editing | Unverified |
| Inventory and backup of database, portraits, retained audio and workflow state | Phase 5 synthetic database and asset rehearsal passed. Live inventory, backup and workflow reconciliation remain deferred |
| Single-PC baseline and two-PC throughput under editing load | Not measured for this pilot |

## Handoff entry template

Append one short entry per work session. Update the phase board and next task above. Link large, sanitised reports instead of pasting logs or transcripts.

```text
Date / phase / model
Status and next task
Repositories and changed files
Contract decisions and deviations
Commands run and results
Evidence location and environment (local, PC A, PC B, shared NAS)
What remains unverified or blocked
Rollback state and any live changes
```

## Session log

Entries below are historical. Follow the current phase board and the latest development strategy above whenever an earlier entry gives different sequencing.

**15 December 2026 · Planning** — Created the plan and tracker. Checked repository entry points, existing watcher locks and staging, importer state and cutoff handling, current local SQLite storage and Pepper computer names. Existing multi-company work predates this plan. No implementation phase has been signed off.

### 15 December 2026 · Phase 1 · Codex · Awaiting second PC

**Isolation.** Separate branch `dev/render-pool-phase1` and worktree `C:\Coding\pepper-render-pool-dev` from `ba655da`. The two briefs and standalone [tools/render-pool-probe](tools/render-pool-probe/README.md) are also available in the original checkout. No staged changes, commits, app hooks, new ports, service restarts or production writes by this session. Existing dirty work preserved. Keep the original watcher and automation in place. Rollback is to close the probe and leave evidence isolated. No migration to undo.

**Implementation.** Windows .NET Framework, no dependencies to install on B. `Store.cs` validates fixed roots, marker, run, paths, checksums and same-directory promotions. `Protocol.cs` takes job then scheduler handles with FileShare.None, releasing in reverse. A generation's completion and the next claim compete for the same immutable slot. An old writer cannot overwrite a filled slot. Attempt-specific media is private until committed. Missed pulses alone never transfer ownership. Observe unchanged sequence with a monotonic timer, obtain exclusive access, re-read and reconcile before retry. Only pulse/visibility records use replacement. `Scenarios.cs` and `Program.cs` implement barriers, evidence, crash children and audit. PowerShell scripts build, package, check mounts and review. See the runbook for exact commands and failure handling.

**PC A evidence.** Windows installation hash `bab9664c215ff1a9`, account hash `9d5e12ca4d7f0a7e` for both roles. The [sanitised results](tools/render-pool-probe/pc-a-evidence.json) include SHA-256s, timings and mount evidence. Raw runs are under `%LOCALAPPDATA%\.pepper-render-pool-lab-v1` or `\\NASPLUS\Vault\.pepper-render-pool-lab-v1`. Final executable SHA-256 `a164a116793a1fa3ef272b1623da44e82cab52f9e456c147457bdc23f99652e3`. Results below are final-build rehearsals only.

| Run | A/B wins of 100 | Elapsed, slower role | Valid replacement reads A/B | Result |
| --- | --- | --- | --- | --- |
| Local `53b1b8fa5f3e49f7a50aba1f68748725` | 50/50 | 10.59 s | 52/51 | Pass |
| NAS `9ec2a2f3362444d98787e41cf76884aa` | 50/50 | 20.10 s | 59/67 | Pass |
| NAS `ada7aaad277048c491bc7dfb60f804e0` | 49/51 | 20.64 s | 63/65 | Pass |

- Ran `Build.ps1`, `negative`, `rehearse local`, two `rehearse nas` runs, then independent `audit` commands. Each had 100 single winners with losing opens denied and post-completion duplicate attempts rejected, a separate contested generation-2 recovery, 12 unguarded no-replace races, five observable beats, held-handle pause, ±12 h clock offsets, simulated share loss, two stale promotions denied, and reconciliation after a lost readback. Forced child death during a partial write recovered once. Death after commit caused no repeat. Both readers observed all 25 replacement versions. No partial committed records. A separate read-only check verified 816 JSON envelopes and 105 distinct terminal WAVs per run. FFprobe confirmed the synthetic one-second 8 kHz mono fixture.
- **Preserved failure** `f27deeac32e64dc5ba42a9d5c6907d7b` on an earlier build. One unguarded rename lost with Windows error 5. The harness initially stopped. Inspection found a valid peer winner and intact loser stage. The stress test now requires both proofs plus matching receipts before counting a loss. This occurred 4 and 3 times in the final NAS runs. Other access denials remain fatal. No delete/retry or overwrite fallback.
- Negative run `bb887543f1a247fe8fca586070594397` rejected unsafe names, corrupt/partial, foreign and incompatible records and wrong-session commits. Invalid run IDs failed. The prepared B launcher refused PC A before registering B. `Review.ps1` rejected a same-PC rehearsal and the incomplete pair. Its successful physical path remains untested.
- Read-only mount metadata showed the watcher at `/production` and n8n/thumbnail API at `/mnt/production` on the same existing Vault volume. `Mount.ps1` ran a unique, disposable, network-disabled Alpine Compose project with only the run subdirectory mounted. Both aliases matched Windows and exchanged nonces. A Linux read of the held Windows file was denied. Prepared-pair A receipt `mount-a-1db1cebe04ab4825a92d9a063087cb7d.json`, sentinel SHA-256 `91ba9b5d0d46dd9babedc11475a6be1c1bbd46b9cc3f1c5eb904a363206b8e5f`. No NAS admin or new hardware used. SMB dialect inspection was unavailable without elevation.

**Risks and handoff.** No physical pair evidence yet. Account access after reboot, real SMB disconnect/durable-handle expiry, physical sleep or power loss and NAS crash durability are unverified. Outages and sleep were injected or paused inside the harness. Process kills exercise abrupt worker loss. Keep automatic takeover disabled if prior exclusion or result status is uncertain. No claim of exactly-once CPU work, paid calls, Linux writers or multi-file production publication. Never disrupt office networking for a test.

After the pair, record both machine/account hashes, timings, failures, contested counts, recovery and both Docker receipts. Investigate any mismatch and repeat on fresh fixtures. Only after genuine two-PC acceptance and a separate user request may Phase 2 use the verified lock order, immutable decisions, identity and recovery contract behind an opt-in switch with a simulated renderer. Reconcile the accelerated 200/600 ms probe timings with the proposed 10/30 s worker and existing 30 s/10 min watcher settings before use. No Phase 2 work started.

### 15 December 2026 · Phase 1 · Physical run and revised signalling

**First pair failed.** [Preserved run summary](tools/render-pool-probe/pair-interrupted.json) for `d7c02703f50b4e2f89f5ca2598ee81ec`. A machine/account `bab9664c215ff1a9` / `9d5e12ca4d7f0a7e`, B `0ff349bdaadafa3c` / `1fae3e4dcfff2315`. Both roles timed out on job046. A saw a sharing violation and published its denial. B reported waiting for that exact file. Its digest and session were valid when re-read from A. No claim or result for job046. Independently checked all 46 previous claim/completion pairs, denial signals and WAV hashes. Each PC won 23. Median interval between ready records was 7.636 s on A and 8.175 s on B. Review.ps1 correctly rejected this run. Do not count these jobs toward a later run.

**Visibility diagnostic.** The first optional helper timed out on startup and was stopped. A revised, bounded check in isolated run `2827a87b39ff4b5e8e8dc5e278d7bd5e` used in-place control bytes and a separate disposable CIFS client. The first lookup of a fresh name succeeded at 1064/115/139 ms. A file Windows had already looked for before publication appeared at 5016/5025/5024 ms. A's SMB missing-name cache is configured for five seconds. This accounts for delays but does not establish why the original wait exceeded 90 seconds. No cache settings were changed.

**Changes.** Store.cs now waits on per-role preallocated signal files, then reads the authoritative checked JSON. Signals never grant ownership. Scenarios.cs waits for announced generation transitions and Program.cs records the specific phase and expected file. No change to immutable slots or lock order. The pinned first build was retained locally. Added check_evidence.py for independent verification and check_visibility.py for controlled diagnosis.

**Rehearsals with revised build.** Negative tests passed (`710af09e627747728e9a829914cca00c`). Local `d1a34cedf37745a6a12f35b572226bb5` and one-PC NAS `c2156cafb2a04eaa83dcdf7507d9aec8` each passed 100 contests, wins 51/49, in 14.10 s and 24.62 s respectively. Independent NAS audit verified 816 JSON envelopes and 105 terminal WAVs. Replacement pair `6d170645b7364094b5444870d1bdb734` has A's verified Docker receipt `mount-a-dd8900283b004e088a036f9c5b9a71a6.json`. Do not close the phase without real pair tests and both receipts.

### 15 December 2026 · Phase 1 · Signal access and regression check

Pair `6d170645b7364094b5444870d1bdb734` stopped at job003 after three completions. A's operation to announce readiness failed with Windows sharing violation 32 while my diagnostic read held an incompatible handle on the signal file. B detected the peer failure. Both failure records and A's local stderr are preserved. This failure was in monitoring and signalling. It supplied no successful two-PC evidence for the remaining scenarios.

Build `fc00001c1dc42a58805ea1405e2466d36b4043348876c7e67b1da000069135e9` keeps the two preallocated signal streams open with compatible read/write sharing. Only the initial notification stream open retries sharing violation 32 for up to five seconds. No retry was added to job claims. **During a live run watch only the local A stdout and stderr.** Read shared evidence after the probe finishes. The new regression test reproduced an initial conflicting read, verified a non-sharing inspector is denied during work and successfully delivered a signal. Negative run `f4283289cc064f79860c824ef72e801b` passed. The new local run `57f61816c1f8414e80213b4fa0b78ee1` (50/50, 13.52 s) and NAS rehearsal `1840f6c7d69f4ebfb26273c37ac9a995` (51/49, 23.41 s) passed all scenarios and independent verification. Preserved earlier executables by hash. The third pair's PC A mount receipt is `mount-a-c3cf199eeece4d2f8913eb8cb9ac2179.json`.

### 15 December 2026 · Phase 1 · First 100 physical contests and a readback failure

On `b49afbf6587b4c5fbf6300399b6d1ed4`, both PCs completed 100 contests in about 55 seconds. Re-reading the record hashes and matching all claim/completion pairs, winner sessions, denials and WAVs confirmed A won 87 and B won 13. Ready intervals had medians of 502/511 ms. These wins reflect the lock race in the harness. No scheduler or fairness logic exists in Phase 1. The subsequent unguarded move test failed. PC B reported FileNotFoundException reading move2.json after losing that race. Both receipts and the intact A winner were visible on inspection. This run does not pass the full protocol.

The next build avoids a preliminary existence lookup on non-replacing rename destinations. The OS must reject any existing destination. The stress test waits up to 15 seconds only on a missing winner readback and checks the winner's digest, job, role and session. It never retries the move, accepts malformed records or converts a missing result into success. The earlier build and raw failures are retained. Interference, delayed publication, exclusion and rejection tests passed in `6729ae5f195440be9ef0a66e6474a422`. Local `b57f8506f37545e889d52032296f97b1` and one-PC NAS `46ee385cba4e482bbfb7b615231c1699` both passed 100/100, 50 wins per role, 13.42 and 24.11 seconds.

### 15 December 2026 · Phase 1 · Heartbeat visibility

Pair `14b13a46e13a4d7db60be24bcd0e2a07` completed all 100 claims in 56.6 seconds (80 A, 20 B) and 12 no-replace races. Independent inspection matched all claim and denial sessions and terminal hashes and verified every move winner. B then reported “Renewal not visible” while A's attempt had published sequence 4. A replaceable pulse name did not provide reliable immediate observation. No takeover or complete run was inferred.

The next build writes immutable pulse records and flushes an attempt-specific sequence hint after each one. B acknowledges beats individually. Only a validated record is evidence of renewal. The test-only counter is limited to five pulses. It is not a long-running worker design. The separate replacement stress test now uses read/write sharing and only retries a denied replacement if it can prove the same single writer still has the staged record and expected previous fixture. All such retries are counted. The job protocol never overwrites.

Negative run `fa7cd5b28b434bca977d31def5ee2285` passed. Local `db4ab951a2834c359dfa3e64a5d013c9` (50/50, 14.59 s) and one-PC NAS `a1ee3d46fca240fc8a4373929bdc4424` (48/52, 24.15 s) completed. The fifth pair uses the prechecked PC A mount receipt `mount-a-a3e3a4a52aad4e10acc3b81231628ac8.json`.

### 15 December 2026 · Phase 1 · Recovery history visibility

Pair `684634e6b9f14cc9b954a26416fcea04` completed 100 claims (88/12), 12 no-replace races, heartbeat and held-handle checks, simultaneous takeover, simulated outage and stale publication rejection. B recovered the killed A child at generation 2. A's immediate post-recovery verification saw an incomplete history and failed closed with “Wrong terminal state midwrite”. Both records and the terminal WAV were subsequently verified from A. The 8,000-byte abandoned stage remained private. B's subsequent after-commit child finished, but this run failed before cross-checks and replacement sampling. All five extra scenarios had a single committed WAV matching the source on later inspection.

After an explicit completion signal, verification now waits up to 15 seconds per missing history slot and validates the entire chain. This read-only wait is outside claim and commit locks. It does not authorize a new attempt. A regression test exposed a valid third slot before the second became visible and verified the recovered owner after it appeared. Negative `75e845d648264e9eaf93fcc06e029c1e`, local `eb8a4e79d5c84073bbb663bd2e77fa74` (50/50, 14.26 s) and NAS rehearsal `6b59c7ecc227465db2a7c7455c610202` (50/50, 23.86 s) passed. Pair 06 uses the PC A Docker receipt `mount-a-f3b9fa2043ac474886cc3e357ac200a1.json`.

### 15 December 2026 · Phase 1 · Continuous reads of replaced names

Pair `cbf566c7fcbd4f6e84b6b75710371677` passed 100 contests (87/13), no-overwrite races, all five heartbeat observations, contested takeover, injected network loss, stale writer and both crash tests. The final replacement test failed. B acknowledged version 0, then timed out after 60 seconds of continuous polling with no acknowledgement of version 12. On A the replacement record was already at 12. A valid old record can remain visible well past the proposed scheduling timeout.

**Controlled experiments on A.** `check_replace.py` in run `774fae090cc84f139a1151059cd3d489` used a disposable Linux CIFS writer with only the fresh run subdirectory mounted. All eight Windows read modes continued to return version 0 during the 14-second polling window after three replacements. With `--quiet`, run `caa32e5c6c18495ca0a8b702e550bf73` observed old data after 7–15 seconds between reads and the latest version after 17–29 seconds. With `--burst`, run `43364c3bed444954957e787445310460` observed version 3 after a 20-second pause following a seven-second burst. These measurements describe this setup only. Do not tune machine-wide SMB settings or assume a fixed cache deadline.

**New test.** Every observed value must be complete, match its digest and payload, and never regress. The reader samples during writes, then stops opening the fixture for 20 seconds if it sees no change for 1.8 seconds. Both directions must still acknowledge versions 0, 12 and 24 within the test limits. Counts and elapsed times distinguish eventual visibility from immediate refresh. Only these separate diagnostic fixtures replace names. Never rely on a mutable shared head for ownership, queued commands, liveness or publication. The immutable decision history remains authoritative. Negative tests `090d3d10755248d6942e9d381b23ece1`, local `b99acb27472a4126bdaf2562e61abb6c` (50/50, 14.41 s) and NAS rehearsal `26dc3e3e119243ae8f9f3eb00f82eeb2` (51/49, 23.88 s) passed. A verified both isolated mounts for pair 07.

### 15 December 2026 · Phase 1 · Verified physical Windows suite · Pair 07

[Sanitised evidence and result digests](tools/render-pool-probe/pair-evidence.json) from `\\NASPLUS\Vault\.pepper-render-pool-lab-v1\a2e0b988db464471adf684e04d8ae873`. Confirmed both Windows verification envelopes and the matching build. Independent `check_evidence.py pair` verified all 826 JSON envelopes, 108 accepted claim generations across 105 logical jobs and 105 terminal WAV hashes. Original synthetic input unchanged. No failed Windows role or partial published file. Source and local logs live in the development worktree and `%LOCALAPPDATA%\PepperProbeBuild` respectively.

| Physical PC | Machine / account hashes | Wins | Median / p95 contest | Suite duration before audit |
| --- | --- | ---: | --- | --- |
| A | `bab9664c215ff1a9` / `9d5e12ca4d7f0a7e` | 89 | 244 / 715 ms | 171.285 s |
| B | `0ff349bdaadafa3c` / `1fae3e4dcfff2315` | 11 | 380.5 / 738 ms | 171.670 s |

- One winner, one conflicting open and a rejected duplicate per contest. All 12 independent non-replacing move races had one winner. Both roles saw the same outcomes. The skewed win split is one reason to keep explicit scheduling separate from lock acquisition.
- All five pulse records verified. B's readback of beats 2–5 after notification took 59/54/67/38 ms. During a pause past expiry the live handle blocked takeover. A won contested generation-2 recovery. Both attempted stale promotions were refused. B reconciled a lost acknowledgement without replay.
- A's killed mid-write child left 8,000 private bytes. B committed generation 2. A waited 3,560 ms for the intermediate claim to appear and then verified the chain. B's killed post-commit child left a valid generation-1 result and A refused to reprocess it.
- Replacement fixtures yielded 234 and 219 fully validated reads with zero writer retries. Both readers saw versions 0, 12 and 24 only, each after two quiet intervals for the two transitions. Elapsed times were 43.884 s and 44.137 s. **Repeated reads of replaced filenames are unsafe for freshness.** Treat this as eventual visibility and evidence against a mutable authoritative pointer. Never use the quiet interval as a safety rule.
- The simulated disconnect and pause did not physically turn off a computer or disrupt office networking. Real durable handle retention, NAS power resilience and service-account permissions after reboot remain unproven. The test shows exclusive accepted publication with the two interactive Windows clients. No guarantee of exactly-once computation or external requests.
- A's isolated aliases matched sentinel SHA-256 `0d00daac8df2aa6af0d4837e6bc30d08835c7c2f4954221ce24d3549b5a9c288`. A's attempted Linux read of the Windows-held test file was denied. Initial `Review.ps1` passed the Windows audit then stopped on missing B mount evidence. Keep this as an open compatibility gate. No need to repeat the Windows suite for the Docker check.

**Handoff after sign-off only.** Use Windows job-before-scheduler exclusion, immutable generation slots and versioned records, explicit notification and missing-read reconciliation. Keep handle loss fail-closed. Do not transfer the five-beat test cap, accelerated timeouts or fixed-length probe notifications into a persistent worker. Reconcile defaults with existing watcher timing and test fairness and unavailable telemetry in an isolated simulated worker only when the user asks for Phase 2. Preserve every production safeguard above.

### 15 December 2026 · Phase 1 · PC B prerequisite confirmed

The editor supplied PC B’s console output. The verified run, session, build, result counts and timings match the saved Windows evidence. The subsequent mount-only step stopped with PowerShell `CommandNotFoundException` for `docker` before the first Docker volume inspection. The editor confirmed Docker is not installed on B. The earlier CMD warning about a UNC working directory did not prevent the Windows suite from completing. PC B's Docker access has not been tested. This is a missing prerequisite, not evidence of a NAS permissions failure.

The pinned mount script currently checks for `n8n-1_nas_production` targeting `//NASPLUS/Vault` and an already local Alpine image. Neither was verified on B. A read-only Docker test on A could not bind the UNC folder or mapped drive directly, so do not assume either is a working substitute. No installation, service restart, path or credentials change, Windows rerun, production change or Phase 2 work performed.

### 15 December 2026 · Sequencing decision · PC A through Phase 6

The editor chose to defer physical B until the final steps. Phase 2 will build a reusable two-worker simulator on A for Phases 2–6. The verified Windows protocol is sufficient for this development work. Phase 1 stays open for B's Docker mount evidence and final review in Phase 7. Phase 8 retains the full physical acceptance tests. Earlier instructions to wait for Docker before developing the worker or integrating synthetic approvals are superseded. Updated the plan and tracker in both worktrees. No simulator, production changes, installations or Phase 2 implementation in this session.

### 15 December 2026 · Phase 2 · Codex · Verified on PC A

Built the opt-in worker and two-process simulator in `C:\Coding\pepper-render-pool-dev\tools\render-pool`. The worker uses independent profile, cache, state, logs and loopback ports for Dev A and Simulated B. Stable development IDs survive restarts and each start gets a fresh session. The approval watcher, Pepper and thumbnail backend code stay in their original worktrees. [Runbook and contracts](../pepper-render-pool-dev/tools/render-pool/README.md)

**Coordination.** Job-before-scheduler exclusion uses Windows `FileShare.None` and flushed original handles. An immutable journal records the accepted intent before writing the job’s immutable decision slot. Completion and takeover compete for that next decision slot. Replay checks the chain, slot and output hash. The notification counter is only a read hint. Confirmed exclusion and unchanged attempt observations are required for recovery. Synthetic discovery keys include canonical source identity, export ID, fingerprint and explicit refresh. The existing watcher’s 30-second heartbeat and 10-minute stale threshold are separate from the worker’s 10-second heartbeat and three-miss scheduling timeout.

| PC A run | Evidence | Result |
| --- | --- | --- |
| Local `69f4b08b60f141e4bf09859a47a72002` | 28 completed jobs, 32 claims, 61 decision slots, 11 command acknowledgements, 501 journal records | Pass in 83.50 s |
| One-client NAS `f0fc526ddbb8494b9a429e27c230d2b9` | 28 completed jobs, 32 claims, 61 decision slots, 11 command acknowledgements, 491 journal records | Pass in 124.78 s |
| Negative `8243eba3639f4999b0e5fa703c89acc4` | Explicit opt-in, duplicate command mismatch, corrupt result replay, unsafe alias, reserved Windows name, foreign workspace, incompatible schema and corrupt envelope | Pass |
| Default timings `7e18dd272a78438a92ded53e4370eb7d` | 10.162 seconds between observed heartbeats. Measured 12.20% CPU, 0% encoder and 9,040 MiB free. Neither Adobe process was running | Pass |

- Ran `dotnet build` with isolated artifacts, then `simulator.py start --timing test`, `scenarios --run` and `negative --run`. The NAS run used `start --location nas --timing test`. The read-only audits confirmed two overlapping approvals, at most one per worker, one queue entry per job, Advanced priority before normal work, all input and output digests and one final result per job. Four tied jobs alternated. The suite covered uneven load, stale metrics, offline preference expiry, Adobe holding, pause and restart, drain, delayed and duplicate commands, and explicit retry.
- Real process kills exercised mid-render recovery and release of a Windows handle. A live handle survived missed heartbeats. A real old staged completion lost the no-replace promotion to the successor’s claim. The suite injected outage, delayed reads, export and load states, and a lost completion acknowledgement. One earlier run exposed a test fixture that opened B’s Adobe gate too early. The fixture was corrected. An interrupted NAS run was retained separately.
- [Sanitised evidence](../pepper-render-pool-dev/tools/render-pool/phase2-evidence.json) contains run IDs, sample metrics, timings, verdicts and build digests. Raw results and per-role logs are under `%LOCALAPPDATA%\PepperRenderPoolPhase2\runs`. SMB evidence is under `\\NASPLUS\Vault\.pepper-render-pool-phase2-v1`. Both workers were stopped after the tests. No production services, settings, schedules, databases, credentials or media were changed. No paid requests, deployments or Phase 3 work occurred.
- The workers share PC A’s GPU, OS caches and SMB connection. Positive Adobe detection during real Premiere or Media Encoder export, cross-client SMB visibility, independent GPUs, service-account reboot access, network failover and production throughput remain open for Phases 7–8. The small lab journal is replayed from its start on restart. Sustained replay cost and retention remain to be measured before release. Phase 1 retains its deferred B Docker and final review gates.

### 15 December 2026 · Phase 3 · Codex · Verified on PC A

**Scope.** An opt-in approval mode in [tools/render-pool](../pepper-render-pool-dev/tools/render-pool/README.md) reuses the Phase 2 workers, commands, queue and Windows ownership protocol. Changes cover `ApprovalFiles.cs`, `ApprovalWorker.cs`, `RenderChildren.cs`, `approval.mjs`, `fallback.mjs`, `approval_scenarios.py`, `legacy_rehearsal.py`, `Contract.cs`, `Program.cs`, `Queue.cs`, `Store.cs`, `Worker.cs`, `simulator.py`, the runbook and [sanitised evidence](../pepper-render-pool-dev/tools/render-pool/phase3-evidence.json). Updated both tracker copies. The unversioned `approval-flow` folder was read only. Adapted its naming and identity logic into a planner, used a pinned copy of its actual renderer and replaced destructive watcher operations with journalled, non-replacing moves. The MP4 fixture layout is `media/SHOW/CLIENT_TYPE/03_EXPORTS`. No client-type allowlist.

**Recovery.** Acquire job, then exports-folder exclusion, then short scheduler exclusion. Record normalization before moving the source. Commit the validated publication plan before changing public output. Recovery checks ownership, source hashes and transfer evidence and completes the recorded moves. Only an uncommitted render can be repeated. Old state, abandoned private stages and consumed refresh requests are retained. New watcher state keys use `/production/` with the original Node fingerprint and preserve pre-existing absolute keys. Progress markers follow Pepper's existing filename and fields. State rotation and multi-file publication have visible intermediate steps. Only the pool discovers work until drain, both workers stop and the lab is retired for legacy rollback.

| Final PC A run | Elapsed through legacy rollback | Independent audit |
| --- | --- | --- |
| Local `053ab31425eb464b89c4036e41352000` | 77.270 s | 359 records, 64 decision slots, 24 claims, 26 applied moves, 19 worker kills |
| Single-client NAS `9aefa245eacb411bbd14acb7112c38f9` | 107.657 s | 346 records, 64 decision slots, 24 claims, 26 applied moves, 19 worker kills |

- Ran the equivalent of `python -B simulator.py start --approvals --timing test` and `python -B simulator.py scenarios --run <id>` with local and `--location nas` storage. Both suites used two actual worker processes and synthetic 0.72 s and 5 s clips. Load, Adobe, lost acknowledgement and an invalid GPU index were injected. Actual NVENC P4 and fallback libx264 veryfast encodes passed validation and full audio/video decode. Checked the refreshed V2 frame visually for label, version, date and timecode. The live Pepper UI was not exercised.
- Each run produced four single completions and one intentional needs-review outcome for a same-size source mutation with restored mtime. Tested simultaneous discovery, cutoff, FINAL, unfinished MP4, Adobe intermediate, invalid refresh path, explicit multi-company identity refresh and history. Killed processes during encoding, after staged validation before accepting the plan, and between moves and their acknowledgements. Recovered clean V1/V2 bytes, old reviews, manifests and manual Frame.io sidecars. The same V2 had one active review after refresh. Disabled automatic upload throughout. No upload client in the pool.
- Drained both roles, resumed one, lost a completion acknowledgement and cold-replayed successfully. Stopped both and ran one isolated copy of the original watcher with a throwing upload stub, scoped to the rollback fixture. It continued pool V1 to V2 without losing the earlier state or clean bytes. Both final runs are retired. Verified all session-owned workers stopped. Local data under `%LOCALAPPDATA%\PepperRenderPoolPhase2\runs` and NAS data under `\\NASPLUS\Vault\.pepper-render-pool-phase2-v1`.
- Preserved failures. `d8f4de71720247a091596244e33aa16e` exposed a 278-character identity archive destination. Added Windows extended local and UNC paths and stopped automatic retries for rejected media moves. Later path hardening rejected the private staging directory's trailing slash in `7ff56896870f408d9562e7466c9e427d` and `4122ba93b0cf4df8bd0abaafb8b101aa`. Corrected the planner's directory argument and repeated both suites on fresh inputs.
- Regression checks passed. Phase 2 local `70673ec7f93d4b3696e8b9b18b9c73e8` completed 28 jobs in 84.718 s. Negative `068a6a6f92214e52ab867449e75f1895` passed. Ran Node syntax checks on both watcher and renderer and both lab modules, plus `python -B test-identity-flow.py` with temporary synthetic media. No production services, settings, databases, client media, credentials, schedules or Pair 07 records changed. No paid calls or deployments.
- **Handoff.** Start Phase 4 only on request. Exercise the compact queue and existing progress UI with two isolated Pepper profiles on A. Real B installation and Phase 1 Docker review remain in Phase 7. Defer cross-client visibility, actual export detection, independent GPUs, failover and performance under editing load to Phase 8. The test durations include deliberate crash waits and are not throughput measurements.

### 15 December 2026 · Phase 4 · Codex · Verified on PC A

Added the compact top-bar Render pool indicator and shared queue. Both profiles display worker names, job/client, wait reasons, progress and last updates. Standard users can pause or resume their own worker and retry failed jobs. Pepper’s native bridge keeps worker credentials outside the webview and grants Advanced authority for queued priority and preferred-worker changes. The worker checks authority, job generation and queue state before applying a command. Command readback uses the same ID after a delayed acknowledgement.

- Ran two real Pepper windows with separate configuration and webview storage, two worker processes and one marked local lab project. Both profiles saw the same queued approval. Double-clicking Pause produced one applied acknowledgement. Pausing Simulated B at 80% kept the approval active. After its Pepper window closed, the same worker session completed generation 1 and the published SHA-256 matched.
- Observed the existing client spinner, V2 Rendering row and V2 preview. Opened and cancelled the existing Send for review confirmation using fake integration settings. Stopping the local worker, losing peer telemetry, and injecting a workspace outage produced distinct states. The rollback launch hid the queue with V2 still available.
- The live Retry button submitted one standard command from Simulated B. Dev A completed generation 2. The worker command suite covered forbidden actions, stale sessions and generations, Advanced queued changes visible to both peers, duplicate consistency and refusal to change active renders. Advanced actions were tested through the worker API.
- The first permission run encountered a worker readiness timeout. The suite passed after registration and the harness now waits for registration before injecting test signals. No production services, settings, schedules, credentials or media were changed. The synthetic permission workers were stopped. Dev A and the approval demo workers were left open for inspection.
- The final desktop and frontend builds passed. The regression suites passed 142 Rust tests and 80 frontend tests, with four Rust tests ignored.

[Phase 4 evidence](../pepper-render-pool-dev/tools/render-pool/phase4-evidence.json) · [Desktop lab runbook](../pepper-render-pool-dev/tools/render-pool/README.md#phase-4---pepper-desktop-profiles)


### 15 December 2026 · Phase 5 · Codex · Verified on PC A

**Isolation.** Created `C:\Coding\thumbnail-render-pool-dev` on `dev/render-pool-phase5` from `a7c3723`. Brought across the existing in-progress identity, rendering and transcript source and accompanying tests without modifying the original checkout. Reused local branding and dependencies. No live database, credentials or client media copied. Inspected container mount destinations only. No production, physical PC B or Pair 07 changes.

**Implementation.** In the generator, changed `api.py`, `services/project.py`, `frontend/src/App.tsx`, `api.ts` and `idb.ts`. Added `services/shared_projects.py`, `shared_api.py`, `shared_migration.py`, `frontend/src/sharedEditing.tsx` and `tests/test_shared_projects.py`. In Pepper, separated simulator workspace preparation from queue launch and added `phase5_lab.py`, `phase5_ui.cjs`, `phase5_audit.py`, the [runbook](../pepper-render-pool-dev/tools/render-pool/README.md#phase-5---shared-thumbnail-projects) and [sanitised evidence](../pepper-render-pool-dev/tools/render-pool/phase5-evidence.json).

| Run on PC A | End to end | Synthetic source write freeze | Cold audit |
| --- | --- | --- | --- |
| Local `4a8bd9f04d1646e4b9625a60f99467cd` | 42.47 s | 3.02 ms | 11 saves, 5 assets, 1 transfer, 1 FINAL publication |
| Single-client NAS `e7ef70957a39474e93554d61d1d95152` | 55.77 s | 1.13 ms | 11 saves, 5 assets, 1 transfer, 1 FINAL publication |

- Ran `phase5_lab.py test` locally and with `--location nas`, then `phase5_audit.py` on both IDs. Two separate loopback APIs, local SQLite indexes, asset caches and Chrome contexts used the simulator's marked roots and stable development IDs. Both migrated a legacy single guest and a sponsored multi-company panel. A separate missing-audio fixture was reported. SQLite backup, integrity, IDs, metadata, timestamps, asset hashes, legacy and multi-guest preview hashes matched. Original fixture database and assets stayed intact.
- Dev A acquired generation 1. Simulated B opened read-only, requested control, loaded A's pending guest edit after acceptance and saved a second edit in generation 2. Downloaded its local draft and checked the content. Each race with the same expected parent yielded one 200 and one 409. Rejected nine stale calls covering manual save, layout autosave, portrait replacement, linking, delete, completion, mock sheet insert and resolve, and FINAL. Separate tests covered wrong session, held handle, injected outage, damaged history, premature recovery, pending publication, path rejection and deletion tombstones.
- Stopped both APIs, set aside B's index, restarted B alone and recovered generation 3 after the lab's eight-second unchanged-history window and exclusive recheck. Rebuilt both summaries, searched for the legacy guest, played a 320×180 test video, compared retained WAV bytes and published a decoded 1920×1080 JPEG and INFO.txt. Restored all current heads into a new legacy store after stopping both writers. Post-edit rows and renders matched. Both runs produced identical JPEG and INFO.txt hashes. All Phase 5 processes stopped. The earlier Pepper demo workers were left alone.
- Rehearsal fixes included fractional portrait offsets, a more specific legacy input selector, draft availability after IndexedDB completion, empty legacy guest labels, redundant autosaves, and a playback check compatible with the restricted browser policy. Accelerated Chrome canvas varied around portrait edges between profiles. Final byte comparisons use software canvas. The fixture and restored legacy servers deliberately reject background writes. The Python suite passed 49 tests, frontend passed 13 tests and `npm run build` passed.
- **Handoff.** Shared mode remains opt-in. The generator adapter is in the separate development worktree. Recovery of an unresolved FINAL intent requires inspection. Local draft recovery is by download and manual reconciliation. External processing was disabled and Sheets mocked. Physical SMB clients, GPU rendering parity, real disconnects, independent machine loss and scale tests remain for Phases 7–8. No live migration or switchover. Proceed to Phase 6 only on request.

### 15 December 2026 - Phase 6 - Codex - Verified on PC A

Added the opt-in ingestion adapter and paid-request boundary tests in `C:\Coding\thumbnail-render-pool-dev\services\ingestion.py` and `tests/test_ingestion.py`. Added `phase6_lab.py`, `phase6_audit.py`, `phase6_ops.py`, the [runbook](../pepper-render-pool-dev/tools/render-pool/README.md#phase-6--ingestion-and-openai-request-checkpoints) and [sanitised evidence](../pepper-render-pool-dev/tools/render-pool/phase6-evidence.json). Existing generator APIs, the original n8n scanner and live schedules remain unchanged. Updated both tracker copies.

**Protocol and review.** Per-job Windows exclusion replaces the single-host run lock. Immutable, hashed, numbered slots bind job, workspace, worker/session and attempt; the guarded counter is a lower-bound hint. Checkpoint discovery, extracted retained audio, original project-ID mapping, every actual SDK submission/response (including chunks), transcription, description, headline and final save. Keep credentials and endpoints local. Use the existing editorial/transcription implementation with SDK retries disabled and all fallback submissions gated. Pin unfinished work to its code and model/chunk settings. Failed intent persistence, lost responses, response-store errors, unreadable checkpoints and failed chunks stop automatic resubmission. Operator reconciliation can attach an inspected response or explicitly accept another possible charge. No exactly-once billing promise.

| Final run on PC A | End to end | Cold audit |
| --- | --- | --- |
| Local `ae4ce3ddb94643a5b7a1646fad531583` | 82.37 s | 20 jobs, 57 intents, 52 responses, 17 completions, 56 mock HTTP requests |
| One-client NAS `68a570bf71a44992b7717b270b725ab7` | 177.71 s | 20 jobs, 57 intents, 52 responses, 17 completions, 56 mock HTTP requests |

- Each suite passed 21 scenarios using two separate scanner processes and the actual installed OpenAI SDK against an authenticated loopback counting mock. A contested normal input made one project and exactly three successful HTTP requests: transcription, description and headline. Duplicate notifications made no further requests. Six safe crash boundaries resumed without duplicate successful requests; four unresolved-submission boundaries stayed uncertain until explicit reconciliation. One HTTP 500 caused one submission, with no SDK or model retry. The five informed retries were synthetic and explicitly acknowledged.
- The suites preserved a human edit after transcription, stopped later automation, protected an existing legacy project, retained legacy `-v2` collision mapping and compared IDs against the unmodified importer helper. Checked EXHIBITOR, HUDDLE and PRODUCT plus rejected SOCIAL/CEREMONY, minimum age, source changes, Adobe intermediates and legacy processed fingerprints. Read the verified locked cutoff unchanged. No shared fingerprint compaction or cross-worker cleanup. Shared discovery records contain relative identities, not local paths. Retained real extracted WAV assets and ordered identity/sponsorship metadata.
- Each cold audit verified 21 project records, 23 source-video hashes, project revision ancestry, assets, checkpoint hashes, counts and zero unresolved external attempts. The three deliberately unfinished/review cases are the human edit, existing legacy project and changed-input/Adobe fixture. Both scanners were stopped before single-scanner rollback; outstanding attempts were reconciled first. Rollback uses the same ledger with one simulated scheduler, never the unmodified legacy scanner over pool data. Both final runs stopped all their processes. Earlier Pepper demo workers were left alone.
- All 62 Python tests passed, including 13 new request-boundary tests. SDK argument mismatch, response attachment, failed parallel chunks, stale intent-slot writers, corrupted response replay, failed response storage, disconnect after intent, cutoff tampering and traversal were covered without network calls. Original n8n syntax and identity regression passed. Whitespace checks passed. Paid requests: **zero**.
- Preserved failed and exploratory runs. Review found and fixed replay validation falling through to a model fallback, and a response-storage error escaping legacy retry handling. A NAS contender reports busy after its handle wait. Removed a local path from preliminary discovery records. A synthetic creation failure and a hung extraction launcher were retained; only identified test processes were stopped. Final runs use the installed FFmpeg binary directly, a local synthetic template, extraction timeout and tracked process-tree cleanup. These timings include crash/recovery work and are not throughput measurements.
- **Handoff.** Phase 6 is verified on A only. No production services, settings, schedules, credentials, databases, client media or Pair 07 evidence changed. No migration, deployment, live ingestion switch or physical B work. Phase 7 starts only on request and retains B's Docker/Phase 1 review. Independent SMB clients, real machine/network loss, reboot accounts, production-length chunking, retention cost and real provider billing/timeout behaviour remain acceptance work in Phases 7-8. No live cutover without explicit approval.


### 16 December 2026 - Phase 7 - Codex - In progress on PC A

Built an isolated per-user installation and immutable package publication path in `phase7.py`, `phase7_setup.ps1`, `phase7_api.py`, `phase7_docker.ps1` and `phase7_test.py`. Added an opt-in `render-pool-dev` desktop build with embedded frontend assets; that build requires an isolated profile. The ordinary release keeps the earlier disabled-by-default behaviour. Worker profiles carry the installation contract; the filesystem boundary rejects incompatible/missing contracts before writes. Installed workers omit simulator signal injection and reject foreign browser origins. The generator enforces its local Host/origin and disables external socket connections.

Packages contain allowlisted source/static assets and version-pinned dependencies, including OpenAI SDK and gspread, without production data, credentials or live schedules. A stable physical installation ID is separate from simulator identities. Updates preserve that ID, tokens, ports, mode and shared history. Installation refuses active supervisors or unmanaged workers; bootstrap refuses before changing dependencies. The optional per-user Startup shortcut follows the current package pointer and retries prerequisites while NAS authentication/Docker finish starting. Startup is after sign-in, never before it. Notifications and ingestion triggers are disabled in the lab.

A passed actual NVENC/FFprobe, fonts, runtime, NAS write/read, Docker/Compose/image, preserved mount receipt, WebView2 and local worker/API checks. The initial NAS upgrade rehearsal `c3425d8cfde4448781cd99b74ad2c7c1` passed in 143.189 seconds, preserving every synthetic shared project byte through v1/v2/v1 and the shortcut target. Actual incompatible workers were rejected before shared writes. Final NAS rehearsal `6d9cb16380df49a68b09644579deaf55` passed all 11 checks in 117.151 seconds, including the retrying Startup target. The physical handoff package is `2107a41fd3fbf55e5678be9aa67c7385ec26fe56dc606bd294199fda9e49d052`; its archive hash is in the evidence file. A separate clean-venv run of the published Setup script installed pinned dependencies and started both services, with a matching runtime receipt. No real API or Sheets calls.

The embedded desktop release build passed and launched its own isolated window without Vite; only that test window was closed, leaving production Pepper untouched. Rendered contents were not visually inspected. Rust tests passed 142 with 4 ignored. The worker regression passed on fresh local run `08eb0533ba014590baea2554603c16e1`: 28 completed jobs, 32 claims, 720 journal records, 11 command acknowledgements and 61 decision slots in 186.494 seconds. Earlier readiness/import failures remain retained and described in the evidence, with their owned processes stopped. The final package handles transient HTTP health parsing failures and skips the disabled rembg import in the isolated API.

Physical setup workspace: `93bae2b6ef87434fa541a3ac8d7b6dc3`. Final handoff package is installed and running on A with its worker resumed and generator at `http://127.0.0.1:57822`. Its sanitised runtime receipt passed; the physical audit reports only B missing. The test desktop is closed and automatic startup remains disabled; rehearsal processes and shortcuts were stopped/removed. The B launcher is under the marked Phase 2 NAS lab, outside Production. Source changes on A require a new versioned package and an explicit update on B; saved project revisions/assets use the NAS handover/refresh flow. Credentials stay local per PC and do not ship with updates. Real Google transports, credential provisioning and paid generation remain pre-cutover work; mock/shared mode cannot be enabled merely by setting keys.

Read-only pair 07 audit still verified 108 accepted claims and 105 terminal WAVs, with only B's Docker receipt missing. Its pinned build, original scripts and Windows evidence were not modified or rerun. A separate wrapper supports an existing isolated Vault volume name without changing production configuration. Phase 1 and Phase 7 remain open. Require physical B GPU/NAS/mount/runtime checks, matching versions, separate safe reboots, physical upgrade/rollback and notification review, then final Phase 1 review. No Phase 8, live migration, production schedules/services, credentials or client media changed.

[Phase 7 evidence](../pepper-render-pool-dev/tools/render-pool/phase7-evidence.json) - [Installation and update runbook](../pepper-render-pool-dev/tools/render-pool/README.md#phase-7--isolated-installation-and-upgrades)

### 17 December 2026 - Phase 7 - Portable installer verified on A

NAS rehearsal 36e5dae7bb0b482a888ce20732b1632b passed in 254.391 seconds with only Windows System32 on PATH and invalid host Python and .NET roots. First setup and repeat setup verified private runtimes, NVENC, API health, installation identity, a new session and unchanged shared thumbnail project bytes. A previous failure to resolve Node and FFprobe was fixed by using their absolute package paths.

Published release a7f56d6b173384145f0d9e2e37749d63cacb1dadcac03acba46a74ef09398191 for workspace 93bae2b6ef87434fa541a3ac8d7b6dc3. Updated only the isolated A instance and confirmed a healthy receipt. Use the Simple launcher above on B. The older framework-dependent launchers remain historical. No global runtimes, live integrations, production services or schedules changed. The B runtime, visual checks, physical upgrade and rollback, reboot checks and the separate pair 07 review remain open.

### 17 December 2026 - Phase 7 - Pepper at Windows sign-in

Updated the Simple launcher to 5d177658f98f1fa0a2f23a1245a580fd1b5e9581f2615c741e570f102d46aac5. Portable rehearsal 3580f09384464c49a3a57e75efef1961 passed in 269.074 seconds. Launched the rehearsal Startup shortcut, verified a visible test desktop and local API, rejected duplicate launch, paused the worker, closed the window, verified shutdown and reopened with pause preserved. A now has the matching test Pepper sign-in shortcut. Production Pepper and its GitHub release workflow are unchanged.

This supersedes the earlier standalone startup decision. Verify physical B, active approval drain on desktop close, reboot and actual two-PC startup. The existing signed updater still excludes lab packages. Future production release requirements are in the render pool README.

### 17 December 2026 - Approval-only handoff to Astra

Planning change only. Phase 7 now covers the self-contained Pepper approval workflow through Publish. The renderer source was copied into the development worktree and matches the reviewed hash. Its integration and removal of sibling build dependencies remain pending. Preserve prior thumbnail work for later. The combined test build and Startup shortcut on A remain in place, so avoid duplicate workers and use fresh marked test profiles. Do not use the earlier B launcher for this scope. No deployment, service changes or new physical results.

### 17 December 2026 - Phase 7 approval-only candidate 0.7.5

**Verified on PC A. Physical PC B and Phase 1 remain open.** Use the isolated installer below only for Phase 7. The combined Simple launcher is historical. No production release, feed, schedule, service, client data or integration changes. No Phase 8.

`\\NASPLUS\Vault\.pepper-render-pool-phase2-v1\35da6b13d7e04c5f8792742ade353795\installer\Pepper Approval Test_0.7.5_x64-setup.exe`

SHA-256 `59bc6a28eb5fdfa9b03892ca009d30d3196b3eb2974f153bff2a73cc6b131652`. Rechecked after staging on the marked NAS. [Sanitised receipts and scenario results](../pepper-render-pool-dev/tools/render-pool/approval-candidate-evidence.json) and [runbook](../pepper-render-pool-dev/tools/render-pool/README.md#phase-7-approval-only-candidate).

- Reconciled current main and local editor changes in the dev tree. Pinned the reviewed Pepper renderer. Built NSIS from a clean Pepper-only file export using npm ci and a local Cargo cache. The isolated build uses a distinct product, executable, configuration, Startup shortcut and workspace. The production workflow change prepares inert resources in the signed package. No production activation, CI run, signing keys, feed install or live upgrade exercised.
- PC A used isolated application and WebView profiles in the existing Windows account. PATH was restricted to System32 with invalid external runtime roots. No separate clean Windows account, network firewall sandbox or real reboot. No Docker or generator prerequisite. Existing combined instance and startup entry left alone. Private worker inventory and hashes checked. Startup shortcut manually launched. Installed 0.7.3, upgraded to 0.7.4 and 0.7.5, rolled back to 0.7.4 and restored 0.7.5. Stable identity, one candidate Startup entry, four completed jobs, pause and Published status survived. Candidate closed paused with no owned worker left running.
- On A's marked NAS workspace, V1 used NVENC p4, V2 used forced NVENC failure and libx264 veryfast. 0.7.5 refreshed V2 with fallback, then recovered a second explicit identity refresh after killing the desktop during FFmpeg. Old worker and encode exited. New session reclaimed generation 2 and completed with NVENC. Two earlier V2 identity revisions and V1 retained. All four 1080p reviews and FINAL decoded with audio. The editor's single Publish created only `04_FINAL/ALPHA_EXHIBITOR_FINAL.mp4` plus normal metadata and staging directory. Its 17,511,394 bytes matched PENDING V2 and the original synthetic export, SHA-256 `e7f5fa3c8444e18d847dee32d8d0dbcac279363aab4fdc1c3c48999479450aa3`. No premature FINAL.
- Inspected actual progress, review branding and timecode, earlier details, clean Publish preview and Published row. Manual V1 review hit the disabled integration guard. V2 separate-link prompt cancelled. No real provider calls. Verified active Cancel, minimise and Finish and exit on 0.7.4. Silent reinstall during encoding refused with status 2. Tested concurrent launch on 0.7.5. AVG CyberCapture temporarily displayed a second isolated test window during inspection. Only one real worker registered and one desktop remained. No AVG changes. Simulator now uses the installed .NET host and direct media paths. Packaged worker is a GUI-subsystem binary with hidden children.
- 107 frontend tests and 169 Rust tests passed with 5 ignored. Worker suite passed 28 jobs, 32 claims and 11 acknowledgements. Negative suite passed. Approval suite e3df5b2abcb94c8a9f8cffec5537df19 passed 19 process kills and a cold audit of 388 records. Switch fixture 603d9a4c47264528863695ec52f5ec29 ran legacy V1, Pepper V2 and legacy V3 with isolated SQLite backups, watcher history, sidecar and hash checks. No discovery overlap. Private worker 9606b4f3f63a4bd8b19177e283d8c255 refused a future contract without shared mutation, reported a missing contract and recovered.
- Earlier timing failures missed the short FFmpeg stage during restart. Added a simulator-only synchronisation point. Replaced Chocolatey shims after visible consoles. Restored ProgramFiles for NVIDIA telemetry after an isolated PATH test exposed unavailable encoder readings. A's Premiere signal was unknown. Injected idle for synthetic rendering only, with real load measurements and accelerated timing. No actual NAS disconnect. Check the expanded queue for pause or telemetry status when the compact indicator says Ready.
- Next gates are physical B installation, identity, matching hashes, GPU, NAS permissions, sign-in after separate safe reboots, physical upgrade and rollback, and separate historical pair 07 review. No Docker installation for this candidate. Leave real Adobe detection and physical failover acceptance for explicit Phase 8 authorisation.

### 17 December 2026 - Normal Pepper disabled release rehearsal

- Based on remote main 651354b. Excluded uncommitted editor and Help changes, lab profiles, evidence, credentials and test installers. The shipping worker accepts only a local check. Shared root resolution is blocked before any I/O. First successful Settings check creates a persistent local ID. No queue controls, startup change or background processing. A later signed update is required for activation.
- Local production-format 0.1.66 used disposable signing only. Verified signed installer, extracted app, nine approval files and four media tools files. Tested 105 frontend and 168 Rust cases with five Rust skips. Separate local synthetic approval run passed 19 forced worker exits and legacy handoff. Normal updater parsed both Windows targets and accepted 0.1.64 and 0.1.65. It correctly rejected the lab signature under the production key.
- Separate RC identity and offline settings, no production launch. Repacked 0.1.65 binary, silent upgrade to isolated 0.1.66, downgrade and restoration preserved the config across installers and the ID after first check. Observed Settings, integrations and exit. The old installer leaves inert resource files. Production identity install and live updater remain untested. A has one Approval Test shortcut plus two older lab shortcuts, left untouched.
- No push, live feed change or PC restart. Both updater secrets exist by name. The publisher environment and protected main are outstanding. Confirm certificate backup and per-user trust, hosted signing and corresponding source availability for public FFmpeg distribution. Latest verified production release is 0.1.65. Recheck run numbering before publishing. No Phase 8 or cutover.

### 18 December 2026 - Production approval handover

Production approvals switched to Pepper 0.1.73 at approximately 17:05 UTC. The shared pool is active. The original approval-flow-watcher container remains stopped with restart policy no. Keep it stopped while Pepper owns approvals, including during Compose maintenance. Follow the [rollback procedure](tools/render-pool/README.md#emergency-stop-and-return-to-the-watcher) before restarting it. The other Docker services stayed running. The operator confirmed the shared NAS accounts are trusted. Inherited access was left unchanged.

Both installed PCs matched the same application and resource hashes. Each generated one synthetic review on the isolated NAS with NVENC. Verified source and output hashes, audio/video decoding, timecode and approval branding. PC B recovered from a transient queue validation failure and finished on its second claim. A separate two-worker test on PC A recovered after terminating the first owner. A physical network outage, mid-job loss of the second PC and the first real client export remain unverified.

After activation PC B reported every 22-29 seconds, exceeding the desktop status timeout of 12 seconds. The worker now performs one read-only discovery scan at a time outside the status lock. Queue changes and claims still run under the scheduler and shared control checks. Both PCs need the updated package.

### 21 December 2026 - Thumbnail handover to PC A

Pepper 0.1.76 (c777688 and e52888f, release run 50765359663) took over FINAL ingestion on PC A at 09:15 UTC. Verified the signed updater, installed script hash, fresh worker session, first production scan and receipt of a UNC signal through the mapped workspace. The old sponsorship fixture alone is excluded by fingerprint in the pool's thumbnail-exclusions.txt. No paid call was made for the check. The isolated API image accepted three synthetic projects with mocked AI, skipped Social and found no duplicates. Physical B and a real paid production project remain unverified.

Only A has the local workspace ID in %LOCALAPPDATA%\com.project.sorter\approvals\thumbnail-workspace. Keep it that way while A hosts the API. The same folder contains thumbnail-status.json. Updated publishers signal .pepper/render-pool/v1/thumbnail-inbox after main Publish. Recovery checks every five minutes while A is active. Inspect any pending paid step in 03_EXPORTS/_state/thumbnail-* before retrying.

The n8n container is stopped with restart disabled. Local C:\Coding\n8n-1 Compose puts it behind the legacy-n8n profile and startup targets only thumbnail-api and thumbnail-web. Keep the approval watcher stopped. To hand thumbnail processing back, first disable A by renaming its local thumbnail-workspace file, wait for any in-flight scan to finish and verify the shared ingestion lock is free. Reconcile any ambiguous paid requests before starting the retained n8n container. The legacy scanner does not read Pepper's exclusion list.
