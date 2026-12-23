import test from "node:test";
import assert from "node:assert/strict";
import { insertField, removeField } from "../../src/thumbnail/literal.mjs";
import { chapterErrors, chapterTime } from "../../src/thumbnail/chapters.mjs";

test("linked insertion retains references and snaps to the end of a chip", () => {
  const guest = { field: "Name", id: "g" };
  const company = { field: "Company", id: "c" };
  const body = [guest, " at ."];
  const insert = (caret) => insertField(body, ["Lee", " at ."], caret, company);
  assert.deepEqual(insert(7), [guest, " at ", company, "."]);
  assert.deepEqual(insert(2), [guest, company, " at ."]);
  assert.deepEqual(insert(0), [company, guest, " at ."]);
  assert.deepEqual(insertField([], [], 0, company), [company]);
});

test("removing one linked chip preserves literal text and duplicate references", () => {
  const guest = { field: "Name", id: "g" };
  const body = ["Meet ", guest, " at ", guest];
  assert.deepEqual(removeField(body, 1), ["Meet  at ", guest]);
  assert.equal(body[1], guest);
  assert.deepEqual(removeField([guest], 0), [""]);
  assert.equal(removeField(body, 2), body);
});

test("chapter review anchors a time to its transcript passage", () => {
  const segments = [
    { time: 1, text: "Opening" },
    { time: 5, text: "Next" },
  ];
  assert.equal(chapterTime(segments, 0).passage, undefined);
  assert.equal(chapterTime(segments, 4.9).passage, "Opening");
  assert.equal(chapterTime(segments, 5).passage, "Next");
});

test("chapter validation rejects missing titles, duplicate displayed times and out-of-range times", () => {
  const chapters = [0, 0.5, 12, 34, 45].map((time) => ({
    time,
    label: "Title",
  }));
  chapters[2].label = " ";
  assert.deepEqual(chapterErrors({ chapters, duration: 45 }).map(Boolean), [
    false,
    true,
    true,
    false,
    true,
  ]);
});
