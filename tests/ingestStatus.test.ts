import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { createIngestStatus, type Lease } from "../src/components/ingestStatus.ts";

const unlocked = { locked: false, stale: false, owner: null };
const reads = (lease = Promise.resolve<Lease>(unlocked)) =>
  [Promise.resolve(null), lease, Promise.resolve(null)] as const;

test("workspace refreshes supply overview status and its independent poll resumes on close", async t => {
  t.mock.timers.enable({apis: ["setTimeout"]});
  const requests: string[] = [];
  const status = createIngestStatus(root => {
    requests.push(root);
    return reads();
  });
  let updates = 0;
  const stop = status.watch("Remote", () => updates++);
  await setImmediate();
  for (let i = 0; i < 8; i++) {
    t.mock.timers.tick(750);
    await Promise.all(status.workspace("Remote"));
    await setImmediate();
  }
  assert.equal(requests.length, 9); // One initial read plus eight fresh workspace reads.
  assert.equal(updates, 9);
  t.mock.timers.tick(750);
  await Promise.all(status.workspace("Other"));
  t.mock.timers.tick(750);
  await setImmediate();
  assert.deepEqual(requests.slice(9), ["Other", "Remote"]);
  assert.equal(updates, 10);
  stop();
  t.mock.timers.tick(3000);
  assert.equal(requests.length, 11);
});

test("late results cannot overwrite newer activity or update a closed project", async () => {
  const pending = Promise.withResolvers<Lease>();
  let initial = true;
  const status = createIngestStatus(() => {
    if (!initial) return reads();
    initial = false;
    return reads(pending.promise);
  });
  const owners: (string|null)[] = [];
  const stop = status.watch("Remote", (_, lease) => owners.push(lease.owner));
  await Promise.all(status.workspace("Remote"));
  pending.resolve({...unlocked, locked: true, owner: "old"});
  await setImmediate();
  const last = status.workspace("Remote");
  stop();
  await Promise.all(last);
  await setImmediate();
  assert.deepEqual(owners, [null]);
});

test("a failed lease read remains visible to the workspace and the overview retries", async t => {
  t.mock.timers.enable({apis: ["setTimeout"]});
  let calls = 0;
  const status = createIngestStatus(() => ++calls === 2 ? reads(Promise.reject(new Error("offline"))) : reads());
  let updates = 0;
  const stop = status.watch("Remote", () => updates++);
  await setImmediate();
  const results = await Promise.allSettled(status.workspace("Remote"));
  assert.equal(results[1].status, "rejected");
  await setImmediate();
  assert.equal(updates, 1);
  t.mock.timers.tick(1500);
  await setImmediate();
  assert.equal(updates, 2);
  stop();
});
