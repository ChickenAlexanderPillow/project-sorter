import { chapterTime } from "./chapters.mjs";
import { splitDescription, titleCase } from "../../src-tauri/resources/media-tools/copy.mjs?sections";

export function neededFields(d) {
  const done = d.generatedFields || {};
  const fields = [];
  if (!done.headlines && (!d.title.trim() || (d.type === "HUDDLE" && !d.sub.trim())))
    fields.push("headlines");
  const credits = (d.upstream ?? d.identity).people.flatMap((p) => [
    { field: "Name", id: p.id },
    ...(p.title ? [", ", { field: "Title", id: p.id }] : []),
    " at ", { field: "Company", id: p.company_id, guest: p.id }, ". ",
  ]);
  // Native JSON can arrive with object keys sorted differently.
  const isCredit = (part, i) => typeof part === "string" ? part === credits[i] :
    part.field === credits[i]?.field && part.id === credits[i]?.id && part.guest === credits[i]?.guest;
  if (!done.description && (!d.body.length || d.body.every(p => typeof p === "string" && !p.trim()) ||
      (credits.length === d.body.length && d.body.every(isCredit))))
    fields.push("description");
  if (d.segments.length && d.chapterSource !== d.id &&
      (d.chapterSource || !d.chapters.length || d.chapters.some(c => c.unresolved)))
    fields.push("chapters");
  return fields;
}

// Only link unambiguous mentions in newly generated prose.
function descriptionParts(text, companies, product) {
  const names = new Map();
  for (const { name, id } of companies) {
    const key = name.trim().toLowerCase();
    if (key) names.set(key, names.has(key) ? null : { field: "Company", id });
  }
  const key = product?.trim().toLowerCase();
  if (key) names.set(key, names.has(key) ? null : { field: "Product" });
  const alternatives = [...names.keys()].sort((a, b) => b.length - a.length)
    .map(name => name.replace(/[.*+?^$\x7b}()|[\]\\]/g, "\\$&"));
  const normalize = s => s.replace(/\b(ai|aml|kyc|kyb|b2b|b2c|gdpr|api|ukgc|usdt|nft|crm)\b/gi, word => word.toUpperCase());
  if (!alternatives.length) return [normalize(text)];
  const pattern = new RegExp("(?<![\\p{L}\\p{N}_])(" + alternatives.join("|") + ")(?![\\p{L}\\p{N}_])", "giu");
  const parts = [];
  let start = 0;
  for (const match of text.matchAll(pattern)) {
    const reference = names.get(match[0].toLowerCase());
    if (!reference) continue;
    if (match.index > start) parts.push(normalize(text.slice(start, match.index)));
    parts.push({ ...reference });
    start = match.index + match[0].length;
  }
  if (start < text.length) parts.push(normalize(text.slice(start)));
  return parts;
}

export function deliveryPatch(d, fields, result, retry) {
  const generatedFields = { ...d.generatedFields };
  const patch = { generatedFields };
  if (fields.includes("headlines") && result.choices?.length) {
    const first = result.choices[0];
    patch.headlineSet = { source: d.id, choices: result.choices };
    if (retry === "title" || (!retry && !d.title.trim()))
      patch.title = d.type === "PRODUCT" ? first.title : titleCase(first.title);
    if (d.type === "PRODUCT" && (retry === "title" || !d.product?.trim()))
      patch.product = patch.title || d.title;
    if (d.type === "HUDDLE" && (retry === "sub" || (!retry && !d.sub.trim())))
      patch.sub = titleCase(first.sub);
    generatedFields.headlines = true;
  }
  if (fields.includes("description") && result.description?.trim()) {
    const people = d.type === "PRODUCT" ? [] : d.identity.people;
    const credits = people.flatMap((p, i) => [
      ...(i ? [i === people.length - 1 ? " and " : ", "] : []),
      { field: "Name", id: p.id },
      ...(p.title ? [", ", { field: "Title", id: p.id }] : []),
      " at ", { field: "Company", id: p.company_id, guest: p.id },
    ]);
    let summary = result.description.trim();
    // Some responses repeat the supplied speaker before the linking verb.
    const lead = summary.match(/^([^.!?\n]+?)\s+discuss(?:es)?\s+/i);
    if (lead && people.some(p => p.name.trim() &&
        lead[1].toLowerCase().includes(p.name.trim().toLowerCase())))
      summary = summary.slice(lead[0].length);
    const parts = descriptionParts(
      credits.length ? summary.replace(/^(?:discuss(?:es)?\s+)+/i, "") : summary,
      d.identity.companies,
      d.type === "PRODUCT" ? patch.product || d.product || d.title : undefined,
    );
    patch.body = credits.length
      ? [...credits, people.length === 1 ? (people[0].title ? ", discusses " : " discusses ") : " discuss ", ...parts]
      : parts;
    const sections = splitDescription({ body: patch.body });
    if (retry === "highlights") delete patch.body;
    else patch.body = sections.body;
    if (retry !== "description" && (retry === "highlights" || !d.highlights?.length))
      patch.highlights = sections.highlights;
    generatedFields.description = true;
  }
  if (fields.includes("chapters") && result.chapters?.length) {
    const chapters = [];
    for (const { index, label } of result.chapters) {
      const time = index === 0 ? 0 : d.segments[index]?.time;
      if (!Number.isFinite(time) || time >= d.duration || !label?.trim() ||
          Math.floor(time) <= Math.floor(chapters.at(-1)?.time ?? -1)) continue;
      chapters.push({ ...chapterTime(d.segments, time), label: label.trim() });
    }
    if (chapters[0]?.time === 0) {
      patch.chapters = chapters;
      patch.chapterSource = d.id;
    }
  }
  return patch;
}

// A quick collapse/reopen may attach a second editor to the same paid job.
const pending = new Map();
// If the client was collapsed before completion, reuse the result only
// for the exact same saved draft and requested fields on its next open.
const retained = new Map();
export function retainResult(key, result) {
  if (retained.size >= 12) retained.delete(retained.keys().next().value);
  retained.set(key, result);
}
export function generateOnce(key, run) {
  if (retained.has(key)) {
    const result = retained.get(key);
    retained.delete(key);
    return Promise.resolve(result);
  }
  if (!pending.has(key)) pending.set(key, Promise.resolve().then(run).finally(() => pending.delete(key)));
  return pending.get(key);
}
