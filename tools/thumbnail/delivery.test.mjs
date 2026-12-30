import test from "node:test";
import assert from "node:assert/strict";
import { deliveryRequest, generate } from "../../src-tauri/resources/media-tools/editorial.mjs";
import { resolveCopy } from "../../src-tauri/resources/media-tools/copy.mjs";
import { deliveryPatch, neededFields, generateOnce } from "../../src/thumbnail/delivery.mjs";

const draft = {
  type: "HUDDLE", id: "v1", title: "", sub: "", chapters: [], duration: 75,
  segments: [{ time: 1, text: "Opening" }, { time: 28.4, text: "A new market" }],
  identity: { people: [{ id: "p", name: "Jane", company_id: "c" }], companies: [{ id: "c", name: "Example" }] },
  body: [{ id: "p", field: "Name" }, " at ", { guest: "p", field: "Company", id: "c" }, ". "],
};
const q = { mode: draft.type, transcript: draft.segments.map(s => s.text).join("\n"), companies: ["Example"], guests: ["Jane"] };
const result = {
  choices: [{ title: "A new market", sub: "What changed" }],
  description: "a new launch.",
  chapters: [{ index: 0, label: "Opening" }, { index: 1, label: "Launch" }, { index: 3, label: "Invalid" }],
};
const complete = { ...draft, ...deliveryPatch(draft, neededFields(draft), result) };

test("repeated speaker credits and chapter wording stay out of generated highlights", async () => {
  const fields = ["description"];
  const description = {
    intro: "Jane of Example discusses traffic during tournaments.",
    highlights: [
      { emoji: "⚽", text: "Passing the World Cup traffic test" },
      { emoji: "🤝", text: "Securing new partnerships across Europe" },
      { emoji: "📈", text: "Securing new partnerships across Europe" },
    ],
  };
  const response = await generate({ ...q, fields, duration: 253, chapterLabels: ["World Cup traffic test"] }, "", async () => ({
    status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify({ description }) }] }],
  }));
  const updated = { ...complete, ...deliveryPatch(complete, fields, response) };
  const copy = resolveCopy(updated);
  assert.equal(copy.introValues.join(""), "Jane at Example discusses traffic during tournaments.");
  assert.equal(copy.highlightText, "🤝 Securing new partnerships across Europe");
  const revised = { description: "another topic.\n\n📈 New data on market growth" };
  const intro = deliveryPatch(updated, fields, revised, "description");
  const points = deliveryPatch(updated, fields, revised, "highlights");
  assert.equal(intro.highlights, undefined);
  assert.equal(points.body, undefined);
  assert.equal(resolveCopy({ ...updated, ...points }).highlightText, "📈 New data on market growth");
  const legacy = { ...updated, highlights: undefined, body: [...updated.body, "\n\n" + copy.highlightText] };
  assert.equal(resolveCopy(legacy).info, copy.info);
  assert.equal(copy.values.join(""), "Jane at Example discusses traffic during tournaments.\n\n🤝 Securing new partnerships across Europe");
  assert.ok(copy.info.endsWith(copy.values.join("") + "\n\n00:00 Opening\n00:28 Launch\n"));
});

test("description keeps credits, acronyms and repeated company references", () => {
  const identity = {
    people: [{ ...draft.identity.people[0], title: "CEO" }],
    companies: [{ id: "c", name: "Mindway AI" }],
  };
  const d = { ...draft, identity };
  const { body } = deliveryPatch(d, ["description"], {
    description: "Discusses discusses responsible gambling and ai. It covers mindway ai’s focus on aml and kyc.",
  });
  const copy = () => resolveCopy({ ...d, body }).values.join("");
  assert.equal(copy(), "Jane, CEO at Mindway AI, discusses responsible gambling and AI. It covers Mindway AI’s focus on AML and KYC.");
  identity.companies[0].name = "Updated";
  assert.equal(copy().split("Updated").length, 3);
});

test("initial delivery uses linked credits and real passage times, reopen does no work", () => {
  assert.deepEqual(neededFields(draft), ["headlines", "description", "chapters"]);
  assert.deepEqual(neededFields(complete), []);
  assert.equal(complete.chapters.length, 2);
  assert.equal(complete.chapters[1].time, 28.4);
  assert.match(resolveCopy(complete).info, /^#TITLE\nA New Market - What Changed[\s\S]*Jane at Example discusses a new launch\./);
});

test("new cut requests only chapters and preserves manual edits and intentional removals", () => {
  const next = { ...complete, id: "v2", title: "Edited", body: ["Edited body"], chapters: [] };
  const fields = neededFields(next);
  assert.deepEqual(fields, ["chapters"]);
  assert.deepEqual(deliveryRequest({ ...q, fields }).text.format.schema.required, fields);
  const updated = { ...next, ...deliveryPatch(next, fields, result) };
  assert.equal(updated.title, "Edited");
  assert.deepEqual(updated.body, next.body);
  assert.deepEqual(neededFields({ ...updated, chapters: [] }), []);
  assert.deepEqual(neededFields({ ...draft, body: ["Manual"], title: "A", sub: "B", segments: [] }), []);
});

test("unusable suggestions leave only headlines to retry", async () => {
  const fields = neededFields(draft);
  const response = await generate({ ...q, fields }, "", async () => ({
    status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify({ ...result, choices: undefined, headlines: [] }) }] }],
  }));
  assert.ok(response.warning);
  assert.deepEqual(neededFields({ ...draft, ...deliveryPatch(draft, fields, response) }), ["headlines"]);
});

test("simultaneous opens share a single generation attempt", async () => {
  let n = 0;
  const run = () => ++n;
  assert.deepEqual(await Promise.all([generateOnce("v1", run), generateOnce("v1", run)]), [1, 1]);
  assert.equal(await generateOnce("v1", run), 2);
});

test("explicit headline and subtitle retries each replace only their own line", () => {
  const d = { ...complete, title: "Saved headline", sub: "Saved subtitle" };
  const title = deliveryPatch(d, ["headlines"], result, "title");
  assert.equal(title.title, complete.title);
  assert.equal(title.sub, undefined);
  const sub = deliveryPatch(d, ["headlines"], result, "sub");
  assert.equal(sub.sub, complete.sub);
  assert.equal(sub.title, undefined);
});

test("artwork supplies the video title even when an older draft has a separate title", () => {
  const copy = { ...result, videoTitle: "Example enters a new market" };
  const fields = neededFields(draft);
  const saved = { ...draft, ...deliveryPatch(draft, fields, copy) };
  assert.equal(resolveCopy(saved).videoTitle, "A New Market - What Changed");
  assert.equal(resolveCopy({ ...saved, videoTitle: "Manual" }).videoTitle, "A New Market - What Changed");
  assert.deepEqual(neededFields(saved), []);
  assert.equal(deliveryPatch({ ...draft, videoTitle: "Manual" }, fields, copy).videoTitle, undefined);
});
