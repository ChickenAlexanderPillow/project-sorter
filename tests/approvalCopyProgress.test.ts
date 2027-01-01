import test from "node:test";
import assert from "node:assert/strict";
import { approvalCopyProgress, approvalWaitReason } from "../src/components/approvalCopyProgress.ts";

const root = "Z:\\The Huddle\\Production\\";
const path = root + "Remote\\Group\\Sample";
const job = { client: "remote/group/sample", state: "claimed", progress: 42 };

test("approval bars match the entire workspace-relative client path", () => {
  const pool = { mode: "active", jobs: [job] };
  assert.equal(approvalCopyProgress(root, path, pool), 42);
  assert.equal(approvalCopyProgress(root, root + "Other\\Sample", pool), null);
  assert.equal(approvalCopyProgress(root, path + "2", pool), null);
  const share = "\\\\NASPLUS\\Vault\\The Huddle\\Production";
  assert.equal(approvalCopyProgress(share, share + "/Remote/Group/Sample", pool), 42);
});

test("show only live measurements and never suggest an unfinished copy is complete", () => {
  for (const state of ["queued", "interrupted", "failed", "complete", "needs-review"]) {
    assert.equal(approvalCopyProgress(root, path, {mode: "active", jobs: [{...job, state}]}), null);
  }
  for (const progress of [0, -1, NaN]) {
    assert.equal(approvalCopyProgress(root, path, {mode: "active", jobs: [{...job, progress}]}), null);
  }
  assert.equal(approvalCopyProgress(root, path, {mode: "draining", jobs: [{...job, progress: 100}]}), 99);
  assert.equal(approvalCopyProgress(root, path, {mode: "disabled", jobs: [job]}), null);
  assert.equal(approvalCopyProgress(root, path, {mode: "active", jobs: []}), null);
  assert.equal(approvalCopyProgress(root, path), null);
});

test("waiting status distinguishes worker availability from active jobs", () => {
  const pool = { mode: "active", ready: true, jobs: [], workers: [{availability: "offline"}] };
  assert.equal(approvalWaitReason(root, path), "Pool unavailable");
  assert.equal(approvalWaitReason(root, path, pool), "No worker available");
  assert.equal(approvalWaitReason(root, path, {...pool, jobs: [job]}), null);
  assert.equal(approvalWaitReason(root, path, {...pool, jobs: [{...job, state: "failed"}]}), "Needs attention");
  assert.equal(approvalWaitReason(root, path, {...pool, workers: [{availability: "ready"}]}), null);
  assert.equal(approvalWaitReason(root, path, undefined, true), null);
});
