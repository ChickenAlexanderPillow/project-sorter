import assert from "node:assert/strict";
import { nextDraft, replaceSelection, suggestions } from "./draft.js";
import { readFile } from "node:fs/promises";
const media = JSON.parse(
  await readFile(new URL("./media/exports.json", import.meta.url)),
);
const v1 = {
  title: "The Future of AI-First Sportsbook Trading",
  times: media.interview1.times,
  topics: ["Opening", "In play"],
  reviewed: true,
};
const v2 = nextDraft(v1, media.interview1, media.interview2);
assert.equal(v2.reviewed, false);
assert.equal(nextDraft(v1, media.interview1, media.interview1).reviewed, true);
const selection = { text: v2.title, field: "title", start: 14, end: 22 };
assert.equal(selection.text.slice(14, 22), "AI-First");
const options = suggestions(selection, [], {});
assert.equal(
  replaceSelection(selection, options[0]),
  "The Future of AI-Led Sportsbook Trading",
);
v2.title = replaceSelection(selection, options[0]);
v2.topics[0] = "Updated";
const restored = JSON.parse(JSON.stringify({ 1: v1, 2: v2 }));
assert.equal(restored[1].topics[0], "Opening");
assert.equal(restored[1].title, selection.text);
assert.equal(restored[2].title, v2.title);
console.log("Draft carryover, selected rewrite and saved versions passed");
