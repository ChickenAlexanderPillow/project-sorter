# Pepper NAS probe · Phase 1 only

Two independent Windows processes coordinate over files. No Pepper imports, services, listening ports, credentials, clients, databases, paid calls or real renders. Use only the fixed lab on the trusted office share. The application does not discover this tool. The shared folder must be writable only by trusted participants. Digest checks detect corruption, not malicious changes to launchers or records.

## Current project handoff

Pair 07 already passed the two-PC Windows suite. Preserve its run and skip the launchers during Phases 2–6. Build and exercise the development simulator on PC A in a separate test root. In Phase 7 use the [mount-only handoff](../../RENDER_POOL_PROGRESS.md#phase-7-deferred-docker-check) for physical B. The instructions below are for a future explicitly requested physical retest.

## Join a fresh physical test

1. Use the normal editing accounts on two separate Windows PCs with Vault access. Keep both awake. Leave office networking, production and power settings alone.
2. On PC B, paste the new folder printed by `Prepare.ps1` into Explorer. Never reuse an earlier run. Double-click `Join-B.cmd`. Leave the window open. Tell the operator on A when it says it is waiting. No software installation or elevated prompt is required for the Windows checks.
3. On PC A, double-click `Start-A.cmd` in the same folder within 30 minutes. Either PC can start first. The launcher copies the pinned executable and Docker check into a new local folder, verifies both hashes, runs the Windows checks, then checks the Docker paths. Use a fresh run after any timeout or failure. Never delete a lock or edit a receipt.
4. Keep any errors and the run ID. If Docker, the existing Vault volume or local Alpine image is unavailable, leave the mount check pending. Do not reconfigure Docker or pull an image. A missing Docker check can be repeated separately on the affected PC with `Mount.ps1 -Run <id> -Role b` or `-Role a` from the matching package.
5. On A, run `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Review.ps1 -Run <id>` from this directory. Confirm both physical machines and intended account hashes, inspect timings and failures, and update the tracker manually. A Windows result alone cannot close the phase. The execution-policy option applies only to the launched PowerShell process.

If Windows blocks the package, keep the error and stop. Never disable security controls. If the run folder already contains role files, check with the operator before launching a second copy. No background task waits between runs.

If B's Docker receipt is missing after both Windows audits pass, use the mount-only launcher in the tracker. For a future run, the operator on A can create a new one with `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\PrepareMountCheck.ps1 -Run <id>`. It checks the script against the trusted source copy and generates a one-run launcher in the marked lab. On B it checks for a local Linux Docker engine and runs the pinned mount check only. It does not create a volume, change credentials, start services or rerun the worker. Missing Docker infrastructure leaves the gate open.

Monitor a running test from its console or local redirected stdout/stderr only. Never open the live signal streams in an inspector. A read that denies write sharing interrupted the second physical run. Both streams now stay open across the run. Only notification startup retries sharing violations, for at most five seconds. Read the evidence directory after the clients finish.

## Rehearse or prepare a fresh invitation

Use Windows PowerShell on A from this directory. The .NET Framework 4.x x64 compiler ships on this PC. No package restore or system configuration is required. **Do not rebuild while an invitation or an evidence review is open.** A new build has a different SHA-256. Keep the original local executable for auditing.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Build.ps1
$exe = "$env:LOCALAPPDATA\PepperProbeBuild\probe.exe"
& $exe negative
& $exe rehearse local
& $exe rehearse nas
# Substitute the returned NAS rehearsal ID
& $exe audit nas <id>
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Mount.ps1 -Run <id> -Role a
# Print a fresh two-PC folder. This creates no role or listener.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Prepare.ps1
```

The fixed roots are `%LOCALAPPDATA%\.pepper-render-pool-lab-v1` and `\\NASPLUS\Vault\.pepper-render-pool-lab-v1`, outside the production tree. Only a marked lab and a new 32-hex run directory may be created. File components are generated, with no caller-selected root, drive, UNC, media input or command. Unknown schemas, foreign runs, reparse points, malformed records and unexpected I/O errors stop the test. No automatic cleanup. Retain evidence and orphaned stages. Remove only reviewed, finished probe-owned folders. Reparse checks are not protection against a hostile administrator racing path changes.

## Protocol under test

The first physical run [stopped after 46 claims](pair-interrupted.json). A named file was present on A but B timed out waiting for it. The revised probe preallocates two 40 KiB notification files. Each role writes only its own file, one fixed-width entry per signal after publishing the corresponding JSON. The peer polls the existing file, then opens and validates the announced record. Incomplete entries cannot grant permission. Slots, handles, source hashes and owner checks remain authoritative. A failed run is never resumed in place. Failure records now include the job and the filename being awaited.

- The install identifier is a truncated, namespaced SHA-256 of Windows MachineGuid for this probe. The account uses a separate SID hash. Identical cloned IDs block the pair. Each process gets a fresh UUID. No raw identifiers are stored. A and B must use the same binary and sentinel, with distinct Windows identities in pair mode.
- Always open one job handle first with Windows `FileShare.None`, then take the short scheduler handle, then release in reverse. Never wait for a job under the scheduler. Write and flush the original job handle before a guarded transition. Share violation 32 means busy. Neither a timestamp nor a lingering lock filename grants ownership.
- Read the immutable history under the guard. Slot 1 accepts generation 1. The **same next slot** accepts either a completion of generation N or a takeover claim for N+1. Both use same-directory `MoveFileExW` with WRITE_THROUGH, without REPLACE_EXISTING or COPY_ALLOWED. Even a suspended writer that passed an earlier ownership check cannot replace a filled slot. Terminal records reject repeat claims. Attempt WAV files are private until referenced by a winning record. Flush, close, reopen and hash before promotion. Readers validate the record digest, owner, attempt, source and output. No mutable result pointer or multi-file atomicity assumption.
- Publish one immutable pulse per attempt and sequence before advancing that attempt's single-writer hint. Read the named pulse and check its identity and digest. Never grant ownership from the hint. The one-byte probe index is capped at five beats and is unsuitable for a long-running worker. B acknowledges each observed renewal. Times in `beatNReadMs` measure local readback after the corresponding notification. Expiry means unchanged sequence for 600 ms on the observer's monotonic clock, scaled to three missed 200 ms beats. Synthetic clocks differ by 24 hours. Recheck the same owner and sequence under exclusion. A live held handle still blocks takeover. Old pulses cannot renew a new attempt. Production intervals remain unchanged.
- A barrier per contest holds the winner open until the peer gets a real sharing violation. Both clients must agree on all 100 attempts and a separate contested stale recovery. The loser retries after publication. Twelve additional unguarded move races test no-overwrite directly. Only this stress test classifies native error 5 as a lost race, after reading back the intact private candidate and the other session's matching winner, then checking both receipts. All unexplained denials fail closed.
- Pause a live owner past expiry, resume it, inject share-unavailable errors into the probe, release its handle, take over, and challenge the new slot with the old staged commit before and after publication. Reconcile a committed result after a simulated read outage. Kill only a child probe with a half-written stage, then another immediately after commit. Both clients also observe alternating full-record replacements in each direction. The input is a generated one-second mono PCM WAV. No real computer sleeps, loses its network, or powers off.
- `Mount.ps1` checks the existing external volume's device and local Alpine image. A unique, network-disabled, disposable Compose project maps **only the run subdirectory** at both original container paths. It checks the sentinel digest, exchanges fresh nonces through both aliases and attempts a read of a Windows-held test file. It never runs commands in production containers. This establishes limited mount interoperability, not Linux ownership or production service-account parity. Windows is the only candidate coordination writer.

## Evidence and limits

Replacing a name can leave a Windows reader returning an older, complete file for a long time. Sample aggressively during concurrent writes and validate every observation. After 1.8 seconds of unchanged data, close the reader for 20 seconds, then measure whether the published version becomes visible. Require ordered acknowledgements of 0, 12 and 24 in both directions and retain the number of pauses. A pass with pauses demonstrates eventual visibility only. The 20 seconds are diagnostic and are not a proposed scheduler timeout. Never use repeated reads of an overwritten name for an authoritative decision.

Optional Windows diagnostic commands are `python -B check_replace.py`, `python -B check_replace.py --quiet` and `python -B check_replace.py --burst`. Each uses a separate disposable CIFS writer with access limited to its new synthetic run directory. They compare read modes, idle intervals and short bursts separated by a 20-second gap. None modifies client cache settings.

The two replacement fixtures are the only replaceable JSON paths. A single writer may retry a denied fixture replacement for up to three seconds only if it can still read both its staged record and the expected prior version. Counts are recorded separately. Job slots never use this path.

For no-overwrite moves the probe validates the parent and generated leaf without querying the destination first. An existing entry makes the rename fail. When a publication race already has a winner, only a missing readback is retried for up to 15 seconds. An invalid digest, conflicting session or unconfirmed result fails the test. The stress test records delayed read counts and wait time. A missing file is never authority to overwrite, break a lock or repeat an external action.

Run `python check_evidence.py pair <id>` from this directory for an independent read-only audit. It verifies job histories, input and terminal media digests, completion and rejection signals, crash evidence, replacement races and existing mount receipts. Check `missingMountRoles` explicitly. This supplemental report can be generated before Docker finishes and does not sign off the run. Use `Review.ps1` for the complete check.

Optional `python check_visibility.py` runs a separate one-PC diagnostic. It uses a fresh isolated run directory and a temporary network-disabled container with the same volume subpath safeguards. Windows first checks one missing name. A second SMB client then publishes that file and another previously unqueried name, and changes an existing control byte. Compare first observations in milliseconds from the initial lookup. These timings include writer delay. This experiment does not establish the cause of every timeout or make a two-PC claim.

Inspect `sentinel.json`, `{a,b}-ready.json`, `*-results.json`, `*-verified.json`, `*-failed.json`, `mount-*.json`, job slots and attempt files. JSON envelopes hash the exact UTF-8 data payload. The audit replays every contest and verifies committed WAVs and winner identities. [PC A summaries](pc-a-evidence.json) and [physical pair evidence](pair-evidence.json) include per-role timings and result hashes. Shared raw records are deliberately outside Git.

A kill releases a process handle. A real client outage may leave a durable SMB handle for longer. Never force-break it. Preserve private drafts and stop when exclusion, readback or commit status is uncertain. Reconcile authoritative slots before retrying. A crashed attempt may have spent CPU before recovery. These checks address accepted ownership and publication, not exactly-once computation or external side effects. They do not prove NAS power-loss durability, real network partitions, reboot access, real render performance or safe migration. If physical fencing fails, keep takeover off and require manual reconciliation or a separately reviewed coordinator. Stop before Phase 2.
