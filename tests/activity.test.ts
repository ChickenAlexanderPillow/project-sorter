import test from "node:test";
import assert from "node:assert/strict";
import { age, compareActivity, latestActivity, oldestFirst, projectTimes } from "../src/components/activity.ts";

const status = {
  edit_ms: 9000, import_ms: 1000, latest_version: 2, versions: [],
  approval_versions: [{version:2, added_at:new Date(2000).toISOString(),
    frameio:{state:"ready",updated_at:new Date(3000).toISOString()}}],
  final_published_at:new Date(6000).toISOString(),
} as Parameters<typeof latestActivity>[0];

test("latest edit affects recency without resetting a workflow wait", () => {
  assert.deepEqual(latestActivity(status,4000), {event:"Project saved",at:9000});
  assert.equal(latestActivity(status,4000,"Send for review")?.at,2000);
  assert.equal(latestActivity(status,4000,"With client")?.at,3000);
  assert.equal(latestActivity(status,4000,"Ready to publish")?.at,4000);
  assert.equal(latestActivity(status,4000,"Published")?.at,6000);
  assert.equal(latestActivity({...status,import_ms:12000},4000)?.event,"Media imported");
  assert.equal(latestActivity(status,0,"Ready to publish"),undefined);
});
test("last modified compares saved work with publication, even after manual publication", () => {
  const manual = { event: "Marked published", at: 11000 };
  const edited = { ...status, draft_ms: 12000, details_ms: 10000 };
  assert.equal(latestActivity({ ...status, edit_ms: 0 })?.at, 6000);
  assert.deepEqual(latestActivity(status, 0, "", manual), manual);
  assert.deepEqual(latestActivity(edited, 0, "", manual), { event: "Delivery saved", at: 12000 });
  assert.equal(latestActivity({ ...edited, edit_ms: 13000 })?.at, 13000);
  assert.equal(latestActivity({ ...edited, details_ms: 14000 })?.at, 14000);
  assert.equal(latestActivity(edited, 0, "With client")?.at, 3000);
});
test("unknown times stay last, regardless of sort direction", () => {
  const older = {event:"A",at:1}, newer = {event:"B",at:2};
  for (const group of ["With client","Ready to publish","Needs attention","Editing","Published","Send for review"]) {
    const oldest = oldestFirst(group);
    assert.ok(compareActivity(undefined, newer, oldest)>0);
    assert.equal(compareActivity(older,newer,oldest)<0,["With client","Ready to publish","Needs attention"].includes(group));
  }
});
test("subtle time labels roll over at minute, hour and day boundaries", () => {
  assert.deepEqual([0,1,59,60,1440].map(m=>age(100,100+m*60000)),["Just now","1m ago","59m ago","1h ago","1d ago"]);
});

test("a copied template starts at its destination date until a newer save", () => {
  const copied = {modified_ms: Date.parse("2026-08-28T08:11:52Z"), created_ms: Date.parse("2026-12-17T14:08:00Z")};
  const row = {...status, versions: [], approval_versions: [], ...projectTimes([copied])};
  assert.deepEqual(latestActivity(row), {event:"Project added", at:copied.created_ms});
  assert.equal(age(latestActivity(row)!.at, Date.parse("2026-12-29T11:50:00Z")), "11d ago");
  const saved = {...copied, modified_ms: copied.created_ms + 5000};
  assert.deepEqual(latestActivity({...row, ...projectTimes([copied, saved])}),
    {event:"Project saved", at:saved.modified_ms});
});
