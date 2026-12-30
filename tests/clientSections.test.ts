import test from "node:test";
import assert from "node:assert/strict";
import { clientSections } from "../src/components/clientSections.ts";

function counts(...groups: boolean[][]) {
  return clientSections(groups.map(videos => ({ videos })), group => group.videos.every(Boolean))
    .map(row => [row.published, row.sectionCount]);
}

test("mixed clients stay active and completed companies count once", () => {
  assert.deepEqual(counts([true, false], [true, true], [true]), [[false, 0], [true, 2], [true, 0]]);
});

test("filtered lists only show a divider for visible published clients", () => {
  assert.deepEqual(counts(), []);
  assert.deepEqual(counts([false]), [[false, 0]]);
  assert.deepEqual(counts([true]), [[true, 1]]);
});

test("published first and pinned runs leave the next active section distinct", () => {
  assert.deepEqual(counts([true], [false], [false], [true]), [[true, 1], [false, 2], [false, 0], [true, 1]]);
});
