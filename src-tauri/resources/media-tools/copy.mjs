// Split a trailing emoji list from older drafts without flattening linked fields.
export function splitDescription(d) {
  if (d.highlights) return d;
  const lines = [[]];
  for (const part of d.body) {
    if (typeof part !== "string") {
      lines.at(-1).push(part);
      continue;
    }
    part.split(/\r?\n/).forEach((text, i) => {
      if (i) lines.push([]);
      if (text) lines.at(-1).push(text);
    });
  }
  const highlights = [];
  while (lines.length) {
    const [first, ...rest] = lines.at(-1);
    if (!first && !rest.length) { lines.pop(); continue; }
    const match = typeof first === "string" && first.match(/^\s*(\p{Extended_Pictographic}\S*|\p{Regional_Indicator}{2})[ \t]+/u);
    if (!match) break;
    highlights.unshift({ emoji: match[1], body: [first.slice(match[0].length), ...rest] });
    lines.pop();
  }
  if (!highlights.length) return { ...d, highlights };
  return { ...d, highlights, body: lines.flatMap((line, i) => i ? ["\n", ...line] : line) };
}

export function resolveCopy(d) {
  const company = d.identity.companies.map((c) => c.name.trim()).join(" & ");
  const subtitle = d.manualSubtitle
    ? d.sub
    : d.type === "PRODUCT"
      ? company
      : d.type === "EXHIBITOR"
        ? company && d.event?.trim()
          ? company + " at " + d.event.trim()
          : ""
        : d.sub;
  const resolvePart = (p) => {
    if (typeof p === "string") return p;
    const person = d.identity.people.find((g) => g.id === p.id);
    return (
      {
        Name: person?.name,
        Title: person?.title,
        Company: d.identity.companies.find((c) => c.id === p.id)?.name,
        Show: d.event,
        Product: d.product || d.title,
      }[p.field]?.trim() || "{" + p.field + "}"
    );
  };
  const { body, highlights } = splitDescription(d);
  const introValues = body.map(resolvePart);
  const highlightValues = highlights.map(row => row.body.map(resolvePart));
  const highlightText = highlights.map((row, i) => {
    const text = highlightValues[i].join("").trim();
    return text ? [row.emoji.trim(), text].filter(Boolean).join(" ") : "";
  }).filter(Boolean).join("\n");
  const values = highlightText ? [...introValues, "\n\n", highlightText] : introValues;
  const stem =
    company
      .replace(/['‘’\x60]/g, "")
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^[._-]+|[._-]+$/g, "")
      .toUpperCase() || "THUMBNAIL";
  const chapters = d.chapters
    .map(
      (c) =>
        Math.floor(c.time / 60)
          .toString()
          .padStart(2, "0") +
        ":" +
        String(Math.floor(c.time % 60)).padStart(2, "0") +
        " " +
        c.label,
    )
    .join("\n");
  const videoTitle = [d.title.trim(), subtitle.trim()].filter(Boolean).join(" - ") || d.videoTitle?.trim() || "";
  return {
    videoTitle,
    company,
    subtitle,
    values,
    introValues,
    highlightValues,
    highlightText,
    stem,
    info:
      "#TITLE\n" +
      videoTitle +
      "\n\n#DESCRIPTION\n" +
      [values.join("").trim(), chapters].filter(Boolean).join("\n\n") +
      "\n",
  };
}

export function titleCase(text) {
  const small = /^(a|an|and|as|at|but|by|for|in|nor|of|on|or|per|the|to|via|vs|with)$/i;
  const words = [...text.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu)];
  return text.replace(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu, (word, offset) => {
    if (/^igaming$/i.test(word)) return "iGaming";
    if (/^ai$/i.test(word)) return "AI";
    if (/[A-Z]/.test(word.slice(1))) return word;
    if (offset !== words[0]?.index && offset !== words.at(-1)?.index && small.test(word)) return word.toLowerCase();
    return word[0].toUpperCase() + word.slice(1);
  });
}

// Keep the original for manual review. Only explicit tokens have authority
// to bind a person. A repeated literal name may be unrelated prose.
export function importTemplate(raw, identity) {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const chapters = [];
  const timestamp = /^(?:(\d+):)?(\d{1,2}):([0-5]\d)\s+(.+)$/;
  while (lines.length && !lines.at(-1).trim()) lines.pop();
  while (lines.length) {
    const m = lines.at(-1).match(timestamp);
    if (!m) break;
    chapters.unshift({
      time: Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]),
      label: m[4],
    });
    lines.pop();
  }
  const text = lines.join("\n").trimEnd(),
    body = [];
  let cursor = 0,
    ambiguous = false;
  for (const match of text.matchAll(
    /\{\s*(Name|Title|Company|Product|Show)\s*\}/gi,
  )) {
    const field = match[1][0].toUpperCase() + match[1].slice(1).toLowerCase();
    const records =
      field === "Company"
        ? identity.companies
        : ["Title", "Name"].includes(field)
          ? identity.people
          : null;
    if (records && records.length !== 1) {
      ambiguous = true;
      continue;
    }
    if (match.index > cursor) body.push(text.slice(cursor, match.index));
    body.push(records ? { field, id: records[0].id } : { field });
    cursor = match.index + match[0].length;
  }
  body.push(text.slice(cursor));
  return { body, chapters, legacy: raw, ambiguous };
}
