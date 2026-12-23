import { DatabaseSync } from "node:sqlite";
import { createHash, randomInt } from "node:crypto";
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const output = resolve(root, "output/thumbnail-copy");
const read = (file) => readFileSync(file, "utf8").replace(/^\uFEFF/, "");
const hash = (data) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");
const save = (file, data) =>
  writeFileSync(file, JSON.stringify(data, null, 2), { flag: "wx" });
const modes = { preview: 0, pilot: 1, full: 6, headlines: 1 };
const action = process.argv[2] || "preview";
const exhibitor = { digitain: [210, "SBC Summit"], playtech: [205, "G2E"] };
const selection = process.argv[3] ?? "digitain";
if (!Object.hasOwn(modes, action) || process.argv.length > (action === "headlines" ? 4 : 3) || !Object.hasOwn(exhibitor, selection))
  throw Error("Choose preview, pilot, full or headlines");
const prices = {
  "gpt-5.4-mini": [0.75, 4.5],
  "gpt-6-luna": [0.1, 0.5],
  "gpt-6.2-sol": [2, 10],
};
const headlines = action === "headlines";
const instructions = read(resolve(here, headlines ? "../../../src-tauri/resources/media-tools/exhibitor.txt" : "editorial.txt")).trim();
const string = { type: "string" };
const list = { type: "array", items: string, minItems: 1, maxItems: 4 };
const properties = headlines ? {
  headlines: { type: "array", items: string, minItems: 3, maxItems: 3 },
} : {
  headline: string,
  subtitle: string,
  description: string,
  highlights: list,
  evidence: list,
};
const format = {
  type: "json_schema",
  name: "thumbnail_copy",
  strict: true,
  schema: {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  },
};
const db = new DatabaseSync(
  resolve(root, "../thumbnail_decoupled/projects.db"),
  { readOnly: true },
);
const query = db.prepare(
  "SELECT id,mode,guest_name,guest_title,guest_company,transcript,headline,subtitle,description FROM projects WHERE id=? AND completed=1",
);
const cases = [
  [210, "Digitain"],
  [230, "HRLadderBox"],
  [233, "Aristocrat Gaming"],
  [227, "Continent 8 Technologies"],
  [205, "Playtech"],
  [193, "BETBY"],
].filter(([id]) => !headlines || id === exhibitor[selection][0]).slice(0, modes[action] || 1).map(([id, company]) => {
  const row = query.get(id);
  if (
    row?.guest_company !== company ||
    !row.transcript?.trim() ||
    !row.headline ||
    !row.description
  )
    throw Error("Check local project selection for " + id);
  const source = {
    format: row.mode,
    company,
    speaker: row.guest_name,
    role: row.guest_title,
    transcript: row.transcript,
  };
  const [description, ...highlights] = row.description
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const saved = {
    model: "Saved project",
    headline: row.headline.replace(/\s+/g, " "),
    subtitle: row.subtitle || "",
    description,
    highlights: [],
  };
  for (const line of highlights) {
    if (/^\d+:\d+/.test(line)) break;
    saved.highlights.push(line.replace(/^[^\p{L}\p{N}]+/u, ""));
  }
  return { id, source, saved };
});
db.close();
const example = {
  model: "Editorial example",
  headline: "Digitain signs more Portuguese operators",
  subtitle: "New launches planned for Q4 and next year",
  description:
    "Digitain has one operator live in Portugal and has signed further deals there. Hmayak Arakelyan, Deputy Chief Commercial Officer for Europe & Africa, explains why he sees room for new suppliers even in tightly regulated markets where established operators have stuck with older systems.",
  highlights: [
    "What World Cup traffic revealed about system capacity",
    "A signed UK deal awaiting launch",
    "Partnerships in Estonia and Belgium",
  ],
  evidence: [
    "we are looking in a sense of Q4 and the next year to launch the projects in Portugal",
    "the big players were used and were more comfortable with the outdated systems that they have had",
    "we have a partner here that is live and we have managed to secure a couple of more deals from Portugal",
  ],
};
function check(copy, source) {
  const flags = [];
  for (const [field, max] of [
    ["headline", 60],
    ["subtitle", 70],
    ["description", Infinity],
  ]) {
    if (!copy[field].trim() || copy[field].length > max)
      flags.push("Check " + field + " length");
    if (
      [source.company, source.speaker].some(
        (x) => x && x.toLowerCase() === copy[field].trim().toLowerCase(),
      )
    )
      flags.push(field + " repeats identity");
  }
  const transcript = source.transcript.toLowerCase();
  if (copy.evidence?.some((s) => {
    const excerpt = s.trim().replace(/^"(.+)"$/s, "$1").replace(/^“(.+)”$/s, "$1");
    return !excerpt || !transcript.includes(excerpt.toLowerCase());
  }))
    flags.push("Unmatched evidence");
  return { ...copy, flags };
}
const cache = resolve(output, "results");
mkdirSync(cache, { recursive: true });
const keyFile = resolve(root, ".env.thumbnail-copy.local");
const key =
  action === "preview"
    ? ""
    : (existsSync(keyFile) && parseEnv(read(keyFile)).OPENAI_API_KEY) ||
      process.env.OPENAI_API_KEY;
if (action !== "preview" && !key)
  throw Error(
    "Set OPENAI_API_KEY in .env.thumbnail-copy.local before running a paid comparison.",
  );
async function generate(model, source, id) {
  const payload = {
    model,
    instructions,
    input: JSON.stringify(source),
    store: false,
    reasoning: { effort: "low" },
    max_output_tokens: 2500,
    text: { format },
  };
  const file = resolve(cache, hash(payload) + ".json");
  if (existsSync(file)) return JSON.parse(read(file));
  console.log("Request", id, model);
  const start = Date.now();
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(120000),
  });
  if (!response.ok)
    throw Error(
      "OpenAI HTTP " +
        response.status +
        " for " +
        model +
        ". Check access or quota. No fallback.",
    );
  const result = await response.json();
  if (result.status !== "completed")
    throw Error("Incomplete response for " + model);
  const text = result.output
    .flatMap((o) => o.content || [])
    .find((c) => c.type === "output_text")?.text;
  if (!text) throw Error("No copy returned by " + model);
  const { input_tokens, output_tokens } = result.usage;
  const [a, b] = prices[model];
  const record = {
    ...JSON.parse(text),
    model,
    actual: result.model,
    ms: Date.now() - start,
    input_tokens,
    output_tokens,
    usd: (input_tokens * a + output_tokens * b) / 1e6,
  };
  save(file, record);
  return record;
}
const review = [];
for (const { id, source, saved } of cases) {
  if (headlines) {
    const show = exhibitor[selection][1];
    const subtitle = source.company + " at " + show;
    if (source.format !== "Exhibitor" || saved.subtitle !== subtitle)
      throw Error("Check exhibitor and event against the saved project");
    const answer = await generate("gpt-5.4-mini", source, id);
    const titles = answer.headlines.map(title => title.trim().replace(/\s+/g, " "));
    for (const title of titles) {
      const count = title.split(" ").length;
      if (count < 5 || count > 8 || title.length > 60 ||
          title.toLowerCase().includes(source.company.toLowerCase()) ||
          title.toLowerCase().includes(show.toLowerCase()) ||
          /the future of|unlocking|driving innovation|what['?]s next/i.test(title))
        throw Error("Review headline before publishing test: " + title);
    }
    if (new Set(titles.map(t => t.toLowerCase())).size !== 3) throw Error("Duplicate headline");
    review.push({id, source, subtitle, entries: [{...answer, headlines: titles}]});
    continue;
  }
  const entries = [saved];
  const baseline = resolve(output, "pilot-pick-" + id + ".json");
  if (action === "pilot" && existsSync(baseline)) {
    const pick = JSON.parse(read(baseline));
    entries[0] = { ...pick, model: "Previous pick ? " + pick.model, actual: undefined, usd: 0 };
  }
  if (action === "preview") entries.push(example);
  else
    for (const model of Object.keys(prices))
      entries.push(await generate(model, source, id));
  for (let i = entries.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [entries[i], entries[j]] = [entries[j], entries[i]];
  }
  review.push({ id, source, entries: entries.map((c) => check(c, source)) });
}
const target = resolve(output, headlines ? "headlines-mini-" + selection + ".html" : action + ".html");
const template = read(resolve(here, headlines ? "headlines.html" : "review.html"));
writeFileSync(
  target,
  template.replace("/*DATA*/", () =>
    JSON.stringify({ action, review }).replaceAll("<", "\\u003c"),
  ),
);
console.log(target);
console.log(
  `Checked ${cases.length} clip(s). Estimated standard token cost of new candidates $` +
    review
      .flatMap((r) => r.entries)
      .reduce((sum, c) => sum + (c.usd || 0), 0)
      .toFixed(4),
);
