# Pepper feature requests

Add one row per idea. Give each request the next available number and keep it as the status changes. For a quick entry, just fill in the request.

| # | Request | Area | Priority | Status |
|---|---------|------|----------|--------|
| 1 | [Generate and publish thumbnails in Pepper](#1-generate-and-publish-thumbnails-in-pepper) | Publish | | New |
| 2 | [Clean and sync audio in Pepper](#2-clean-and-sync-audio-in-pepper) | Edit | | New |

**Priority** — High, Medium or Low  
**Status** — New, Planned, In progress, On hold or Released

## Request details

### 1. Generate and publish thumbnails in Pepper

After publishing a video, an editor should be able to finish the thumbnail and description without leaving the client in Pepper. Today, Pepper handles FINAL ingestion on PC A, but editors still switch to the browser and find the project again. See the [thumbnail handover](RENDER_POOL_PROGRESS.md#21-december-2026---thumbnail-handover-to-pc-a).

**Proposed workflow**

1. Show thumbnail progress in Publish for eligible videos. Open the project linked to the selected client and published version. Flag an older draft when a newer FINAL appears so the editor can decide what to reuse.
2. Preview the published video alongside the transcript. Review suggested quotes, headline, subtitle and description, then edit or copy the text.
3. Start with the appropriate Interview, Exhibitor or Product layout. Preserve show branding, sponsor options, guest details, logos and lower thirds. Let editors position a headshot, choose a video frame or supply an image and see the result live.
4. Save a shared draft independently of delivery. Preview and publish the artwork and `INFO.txt` to the client's `04_FINAL`. Keep vertical delivery separate where available.

**Docker retirement**

Move the editor and the processing handled by `thumbnail-web` and `thumbnail-api` into Pepper and its packaged workers. Use `C:\Coding\thumbnail_decoupled` as the reference. Preserve existing projects, assets, fonts, transcripts and processing history. Reuse the current Publish signals, eligibility rules and safeguards against duplicate paid requests.

**How to verify**

- [ ] Compare representative Huddle, Exhibitor and Product exports with the current generator, including filenames, layout, crop and text. Confirm Social still skips automatic transcription.
- [ ] Reopen an existing project on another PC and continue editing without losing work or paying for a second transcript.
- [ ] Complete a fresh Publish through artwork delivery with both thumbnail containers stopped. Test restart and recovery during processing.
- [ ] Verify backups and rollback, then retire both thumbnail containers and their startup entries. Leave unrelated Docker services alone.

### 2. Clean and sync audio in Pepper

[Delivery plan](AUDIO_CLEANUP_PLAN.md) · [Standalone engine kickoff prompt](AUDIO_ENGINE_KICKOFF.md)

Rewrite the workflow from `C:\Coding\resemble-enhance` inside Pepper. Editors should be able to clean raw microphone recordings and get synchronised tracks ready for Premiere without launching the standalone app or browsing for client folders.

**Proposed workflow**

1. Offer **Clean audio** in Edit for the current client's raw recordings. Allow a single file or a batch. Suggest groups by source folder and let the editor separate takes before syncing. Never group recordings across clients.
2. Run local noise removal in the background using the existing denoise-only settings as the quality baseline. Show queue progress, cancellation and retry. Explain any missing GPU or model requirements before starting.
3. Save individual cleaned tracks using the existing `CLEAN_` naming rules in the client's configured clean audio folder (normally `030_AUDIO_CLEAN`). For multiple microphones in one take, also produce the synchronised multichannel output.
4. Refresh Edit automatically so the editor can compare raw and cleaned audio, audition the sync and reveal the finished files for Premiere.

**Integration**

Use the desktop worker and sync pipeline in `desktop_gui` as references. Build the controls, queue and file handling into Pepper. Package and version the local model runtime so a second PC can set it up through Pepper without a development checkout or standalone GUI.

**How to verify**

- [ ] Compare a noisy single recording and a long interview with the standalone app. Listen for speech loss, clicks at processing boundaries and timing drift.
- [ ] Check microphone alignment at the start and end of a multi-track take in Premiere. Confirm channel order and output names match the existing workflow.
- [ ] Cancel mid-batch and retry a failed sync without repeating successful cleanup. Preserve raw media and previous good outputs, and keep partial files out of Edit.
- [ ] Process two clients in one queue and confirm each receives only its own outputs.

## Template for future requests

```md
### 3. Short title

**Problem** — What gets in the way today?

**Desired behaviour** — What should Pepper do?

**How to verify**
- [ ] Describe an observable result.

**Notes** — Add examples, screenshots, decisions or the release version.
```
