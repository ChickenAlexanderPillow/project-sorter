# Pepper thumbnail editor and shared headshots

Implementation plan · 22 December 2026 · [Publishing and migration](THUMBNAIL_PLAN.md) · [Kickoff prompt](THUMBNAIL_EDITOR_KICKOFF.md)

The [browser prototype](prototypes/thumbnail/main.jsx) demonstrates the interaction. Run `node prototypes/thumbnail/serve.mjs` and open http://127.0.0.1:5198/. Its sample records, browser storage, Settings switch and simulated delivery are development aids. The production editor belongs in Pepper and uses its existing Advanced mode.

## 1. Start a draft during review

- Follow the committed clean export from `tools/render-pool/approval.mjs` to the thumbnail worker. The existing FINAL trigger is too late. Reuse a verified matching WAV or extract once from the committed pending video. Retry safely by workspace, client, asset, version and source hash. Keep review independent. Prevent duplicate processing during transition from `signal_thumbnail`.
- Resolve type from the client, show and aliases from the parent project, and sponsorship from the client's Paid or Sponsored flag. Map Huddle to Interviews, Exhibitor to Spotlight and Product to Product. Carry one resolved record through generation, preview and delivery. Require clarification of missing or conflicting identity before generating affected content.
- Read ordered people and company links through `src/components/clientIdentity.ts` and the client manifest. Support up to four guests, including different companies. A client person ID identifies an appearance within the client. The shared portrait library has its own person ID across projects.
- Save immutable draft revisions with source snapshot, template, chapters, transcript reference, artwork settings and pinned assets. Use Pepper's shared editing handover and stale revision checks. A later export forks a saved revision. Keep prior drafts, manual copy, portraits and published output intact. Offer later upstream changes as an explicit update.

**Check** that an eligible export opens on the correct draft before FINAL exists, retries do not repeat paid work, and other client types and Clips retain existing behaviour.

## 2. Build the editor around the artwork

- Use the current generator design at 5198. Match typography, right-hand headline, backgrounds, logos, lower thirds, positioning, full feathering and sponsored treatment. Omit half right-edge feather. Compare reference renders with `prototypes/thumbnail/checks.html`. Package licensed assets in Pepper. Cache decoded images, masks and composites independently. Draw controls in a separate overlay excluded from JPEGs.
- Hover any element to highlight it and its sidebar counterpart. Double-click editable text to type in place. Support keyboard entry, Escape to cancel, blur to commit and grouped undo. Use plain fields and icon-only rewrite actions with accessible names. Keep guest visibility, Replace, Library and Frame together. Per-person order, crop and lower thirds remain independent.
- Hover, focus or tap a headshot to show Flip, size slider with percentage and Reset on that portrait. Keep controls reachable while dragging the slider. Drag elsewhere on the portrait to reposition. Reset affects only that guest's transform. Hide controls in read-only and export views. Keep filename, ratio, draft history and timestamp review off Artwork.
- Keep chapters and timestamp review in Description. Transcript uses the selected clean video, searchable segments, seek and frame capture. Store frame source hash and time. Reuse unchanged timing only when audio and alignment match. For changed cuts, match passages and preview individual changes. Preserve chapter wording, flag uncertain or removed sections and apply only accepted timings.

## 3. Preserve linked description fields

Use `C:\Coding\thumbnail_decoupled\frontend\src\App.tsx` as the compatibility reference for `extractDescriptionTemplate`, token normalization and chapter splitting. Store structured prose and field references separately from editable chapter labels and times. Keep the outer description format in Settings.

| Template field | Authoritative value |
| --- | --- |
| `{Name}` | Guest name by person ID |
| `{Title}` | Guest job title by person ID |
| `{Company}` | Linked company by company ID |
| `{Product}` | Product name from the product source |
| `{Show}` | Resolved project show, added for Pepper |

For example, `{Name}, {Title} at {Company}, discusses live betting.` displays resolved text with subtle highlights. Bind repeated references to the same record. For multiple people store IDs on each reference so reordering guests cannot swap names. Preserve legacy raw copy and convert only unambiguous matches. Offer review for ambiguous values. Do not infer a guest from a repeated word.

- Allow typing, paste, cut, undo and selected rewrites in prose. Protect variables against partial and cross-boundary changes in both modes. Rewrite only literal spans and reject stale responses or missing, modified or reordered references. Preview changes before replacement. Defer custom prompting.
- Standard mode reads identity from the source. In existing Pepper Advanced mode allow corrections to person name, job title, company and association, product and show where applicable. Derive Exhibitor and Product subtitles again. Clearly distinguish a draft override from a shared source correction. Default to the current draft. Show affected records before changing shared metadata, validate permissions at save, preserve stable IDs and never rename media folders. Offer refresh for other open drafts. Published snapshots remain fixed.
- One resolver supplies artwork, copy, clipboard, preview and INFO.txt. Never output placeholder syntax. Flag missing required values and link to the affected field. Test repeats, similar names, punctuation, pasted paragraphs, source edits, undo, mode changes, imported templates and reordered guests.

## 4. Save headshots by person on the NAS

Proposed location under the configured shared workspace root, shared across shows and independent of client folders. Resolve relative paths through Pepper and inherit workspace access controls.

```text
.pepper/headshots/v1/
  links/<project-id>/<client-id>/<client-person-id>.json
  people/<library-person-uuid>/
    person.json
    assets/<original-sha256>/
      original.<ext>
      versions/<processing-id>/cutout.webp
      versions/<processing-id>/preview.webp
      asset.json
```

1. **Link once.** For a linked guest open their portraits directly. Otherwise suggest matches using names, aliases and company history with thumbnails. Allow confirming an existing person or creating a new one. Never automatically merge on name, employer or face. A title change or new employer keeps the same person ID. Allow correcting a mistaken link without moving old drafts or silently transferring another person's images.
2. **Save automatically on acceptance.** Once linked, accepting a new uploaded or processed headshot adds it to that person's library. No extra Save action. For video frames save only a confirmed guest portrait. Exclude unselected candidates, product stills and group shots. Verify decoded image, dimensions, format and hash. Retain original bytes, versioned derivatives, source project and version, optional frame time, creation time and processor settings. Deduplicate within that person. A new crop, flip or size is a draft edit.
3. **Reuse deliberately.** Show preferred and recent images with dates and origin. Preview before choosing. Store the exact asset hash and derivative version in the draft with its own transform. Keep a verified copy in the project asset store for recovery. A changed preferred photo only affects suggestions. Archive unused assets without breaking old references.
4. **Handle two PCs.** Write unique staging files, verify by readback, then commit immutable assets before publishing manifest references. Serialize person and link updates using a scoped lease and expected revision. Re-read and merge concurrent additions, surface conflicting links. Keep a rebuildable local search index. Refresh on change without replacing pending input. Reject traversal and paths outside the selected workspace.
5. **Recover.** Queue offline additions durably with workspace, person, source and hash. Show pending sync and retry idempotently after verifying the link. On mismatch ask for relinking. Never claim a shared save until verified. A pending library sync alone need not block delivery if the draft's asset is independently verified. Keep existing source files and shared history through migration and rollback.

**Check** on an isolated share that PC A accepts a headshot and PC B finds it for the same guest on a different show. Repeat with same-name guests, renamed company, duplicate uploads, simultaneous additions, a disconnected share, restart and a changed preferred image. Reopen the original project and compare the pinned render.

## 5. Deliver and roll out

- Keep Publish as the single final action in Pepper. Verify latest source, draft revision, resolved required fields, chapter timing and rendered output. Stage clean video, thumbnail JPEG and INFO.txt together. Verify each file, archive the previous package and use the recoverable publish protocol in [the master plan](THUMBNAIL_PLAN.md). Simulate interruption between replacements. Verify republish and Advanced unpublish preserve history.
- Start with fixtures and mocked providers. Test WebView2, keyboard, touch, small windows, multiple people, both orientations and actual JPEGs. Exercise handover and NAS failures on two machines. Record which checks used simulations. Validate a clean signed installation without sibling repositories or a running browser server before enabling a workspace.
- Migrate existing projects and headshots by inventory and dry run, verify hashes and ambiguous identity links, and preserve rollback. Keep the old route available to unmigrated workspaces. Never run both paid workflows for one export.
