import { test } from "node:test";
import assert from "node:assert/strict";
import { approvalCandidate } from "../src/components/approvalCandidate.ts";

const clean = {
  filename: "Talk_V2.mp4",
  relative_path: "APPROVAL\\PENDING\\Talk_V2.mp4",
  version: 2,
  size: 140,
  added_at: "2026-01-01",
};
const copy = {
  ...clean,
  filename: "Talk_V2_APPROVAL_1080p_WM_TC.mp4",
  relative_path: "APPROVAL/Talk_V2_APPROVAL_1080p_WM_TC.mp4",
  size: 50,
};
const status = {
  latest_filename: clean.filename,
  latest_version: 2,
  versions: [clean],
  approval_versions: [copy],
  approval_ready: true,
  approval_in_progress: false,
  issue: null,
};
const candidate = (changes: Partial<typeof status> = {}) =>
  approvalCandidate("demo", { ...status, ...changes });

test("a clean export alone, a render in progress or an unavailable copy cannot be approved", () => {
  for (const change of [
    { approval_ready: false },
    { approval_in_progress: true },
    { versions: [] },
    { approval_versions: [] },
    { approval_versions: [{ ...copy, size: 0 }] },
  ]) {
    assert.equal(candidate(change), undefined);
  }
});

test("older, superseded and unrelated approvals do not unlock the latest version", () => {
  for (const record of [
    { ...copy, version: 1 },
    { ...copy, relative_path: "APPROVAL/SUPERSEDED/" + copy.filename },
    { ...copy, relative_path: copy.relative_path.replace("Talk", "Other") },
  ]) {
    assert.equal(candidate({ approval_versions: [record] }), undefined);
  }
});

test("decisions identify both files and accept root or pending clean sources", () => {
  const current = candidate();
  assert.ok(current);
  assert.equal(current.copy, copy);
  assert.ok(candidate({ versions: [{ ...clean, relative_path: clean.filename }] }));
  assert.notEqual(candidate({ versions: [{ ...clean, size: 999 }] })?.key, current.key);
  assert.notEqual(candidate({ approval_versions: [{ ...copy, added_at: "2026-01-03" }] })?.key, current.key);
});
