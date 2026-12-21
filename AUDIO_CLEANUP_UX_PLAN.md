# Clean audio in Pepper

UX review and proposed changes · 21 December 2026 · Phase 5 manual trial

[Open the proposed screens](docs/audio-phase-5/ux.html) in a local browser. Try [Sync clean files](docs/audio-phase-5/ux.html#cleaned) with two cleaned WAVs selected. The mockups use illustrative data and never access recordings.

**Keep the editor in Files → Audio.** Make a single recording easy to clean and compare. Let the editor build a take when several microphones belong together. Keep the file browser, playback controls and cross-client queue people already use.

## Clean one recording

Hover a raw recording and click the **sponge** icon. That click authorises ordinary cleanup with Dialogue V2 and the client's configured destination. No dialog, profile selector, preview click or success toast. Clicking the filename still previews the recording. Clicking the icon always affects only its row, even within a selection.

Right-click the sponge, tick or raw filename for a one-off preset. All choices use Dialogue V2. 95%, 90% and 80% wet blend in 5%, 10% and 20% of the time-aligned original after treatment. A normal cleanup stays 100% wet.

Use the [Frame.io approval action](src/App.tsx) and [existing styles](src/App.css) as the reference. Reserve a 28 px button with a centred 22 px monochrome sponge and bubbles icon at the right of the row. Show the idle sponge only on row hover. Selection and focus alone keep it hidden. Offer the same action in the context menu. Make the action a sibling of the file button so it can't select, play or start a drag.

| State | What the editor sees |
| --- | --- |
| Ready | A sponge with three bubbles scrubs continuously while the pointer is over the row. |
| Checking or queued | Immediate busy indicator. Further clicks cannot submit the same recording twice. |
| Cleaning | Loop the scrub beside the 3 px progress bar while cleaning. Reveal a separate **Cancel job** button on hover or focus. Give the scope for a batch. |
| Verified | Small tick. Click to hear the clean version at the same position. **Clean again…** lives in the context menu. |
| Needs attention | A small warning with an actionable explanation beside the recording. Keep other recordings usable. |

Use the muted Pepper icon colour and rounded outline for the curved sponge, pores, base and bubbles. Keep the full motion inside the icon with 3 px of button padding on each side. It rocks and compresses over a 960 ms loop while three staggered bubbles rise and fade over 1.44 seconds each. Respect reduced motion with a static icon. Only animate during active cleanup or hover. Keep the tick for verified results.

Use the existing preview and confirmation calls behind the click. Check the captured client, source, settings and output before submitting the returned confirmation token. If everything already matches, just expose the verified result. Never infer readiness from a filename. Stop on a changed input, conflicting output, unverified source or replacement request. Ask only for the specific decision needed. Keep originals and archived versions safe. First-time setup and repair remain explicit.

## Sync the selection

**Select microphones → Clean & sync.** That's the whole ordinary workflow. The selected files are one take. No channel order, roles, take editor or mandatory typing. Keep the player visible.

| Selection | Actions beside search |
| --- | --- |
| One file | No batch controls. Raw files have the hover action. Clean files have playback and comparison. |
| Two or more raw recordings | **Clean** for separate WAVs, **Clean & sync** for one take. Hide redundant cleanup when every result is current. |
| Two or more clean recordings | Show **Sync** as the only processing action. Use the selected WAVs directly, with no cleanup, profile picker or duplicate Sync only option. |
| Mixed raw and clean | **Clean & sync** reuses verified matching WAVs and cleans only missing inputs. |
| A mic plus its own clean copy | Show **Choose one version of Guest** beside the selection. Never count the pair as two mics. |

- Keep Ctrl/Shift selection. For long lists, offer **Select raw recordings** on the Raw heading. Show the count. Never sync on selection alone or include a hidden, unrelated or different-client recording.
- The small **…** menu offers **Sync only** to use the selected versions untouched, and an optional take name. Use a meaningful shared source folder if available, otherwise **Take 01**, **Take 02** and so on. Skip generic folder names. Reuse a known matching take before allocating another name. Check availability again before writing. Never silently replace a MOV.
- Use stable file-list order and source-derived labels internally to satisfy the existing worker. Keep them out of the editor's way. After sync, list the MOV under **Synced** above Clean and Raw. Use recording names for solo playback.
- If a needed WAV is already processing, show its progress and avoid a duplicate job. If sync fails, keep successful WAVs and offer **Retry sync** once all inputs are ready. For uncertain alignment offer **Check Guest against Host** and a listen action.

## Keep editing

Show progress inline and retain the title-bar waveform for the cross-client queue. Prioritise running jobs, actionable failures and interrupted work. Collapse completed history. Preserve explicit resume and existing cancellation safeguards. Use indeterminate feedback during startup until measurable progress is available.

Refresh only the affected client. Never steal selection, playback or scroll on completion.

### Jump between matching recordings

- Give the selected recording the normal full highlight. Tint its verified counterpart at roughly half the highlight opacity in either direction. Keep text readable. Derive this tint separately from selection, so it never affects counts, keyboard ranges, drag, cleanup or sync.
- Replace the player toggle with one **Jump to raw** or **Jump to clean** action beside the filename. Move selection and focus to the matching row, scroll it into view and leave the former row softly highlighted. The verified tick also jumps to the clean file. Hide the jump when no verified match exists or several files are selected.
- Preserve time, playback state, volume and mute when jumping. The filename and Explorer action follow the selected version. When soloing a synced track, reveal the actual MOV. Preserve the existing offset correction. A waveform and short comparison loop are optional later refinements.

## Delivery checks

1. **Row action** in ClientFiles, AudioTools and audioQueue. Test focus, hover, repeated clicks, drag, slow startup and setup. A single click on an eligible file must reach the queue without a dialog. A stale output must remain intact.
2. **Selection actions** in the same toolbar. Test independent cleanup, mixed reuse, duplicate mic detection, repeated takes, naming collisions and two clients. Verify the real outputs in a disposable Premiere project.
3. **Results and recovery** in AudioCompare, InlineAudioPlayer and AudioQueue. Test switching versions mid-playback, revealing the correct file, cancelling, restarting and retrying sync without re-cleaning.
4. **Listening polish** after the basic path works. Load waveform data on demand without delaying playback.

Keep the [local trial boundaries](AUDIO_ENGINE_PHASE_5_STATUS.md). No automatic intake, production rollout, shared-drive publication or change to the sound processing.

## Evidence from the current trial

In North, Pepper initially selected CLEAN_Guest.wav. Clean audio then opened a disabled single-mic sync form. Checking Guest.wav showed a temporary console and a 49% startup indicator, followed by **Start cleanup** even though the file was verified for reuse. Switching to Clean left the raw filename and Explorer target in place. The review stopped before submitting a job.

Current captures · [Single file](docs/screenshots/audio-phase-5/guestreview.jpg) · [Take](docs/screenshots/audio-phase-5/order.jpg) · [Queue](docs/screenshots/audio-phase-5/guestqueue.jpg) · [Player](docs/screenshots/audio-phase-5/guestdone.jpg)
