// Store the template in the draft. Browser selection offsets refer to its visible text.
export function description(draft) {
  const values = {
    Name: draft.name,
    Title: draft.role,
    Company: draft.company,
    Product: draft.title.replace(/\s+/g, " ").trim(),
    Show: draft.event,
  };
  let text = "",
    cursor = 0;
  const parts = [];
  for (const m of draft.body.matchAll(
    /\{(Name|Title|Company|Product|Show)\}/g,
  )) {
    const literal = draft.body.slice(cursor, m.index);
    text += literal;
    if (literal) parts.push({ text: literal });
    const value = values[m[1]]?.trim() || m[0];
    parts.push({
      text: value,
      key: m[1],
      token: m[0],
      start: text.length,
      end: text.length + value.length,
      missing: !values[m[1]]?.trim(),
    });
    text += value;
    cursor = m.index + m[0].length;
  }
  const tail = draft.body.slice(cursor);
  if (tail) parts.push({ text: tail });
  return { text: text + tail, parts };
}
export function templateEdit(view, next) {
  const { text, parts } = view;
  if (text === next) return parts.map((p) => p.token || p.text).join("");
  let start = 0,
    end = text.length,
    right = next.length;
  while (start < end && start < right && text[start] === next[start]) start++;
  while (end > start && right > start && text[end - 1] === next[right - 1]) {
    end--;
    right--;
  }
  let result = next;
  for (const part of parts.slice().reverse()) {
    if (!part.key) continue;
    if (start < part.end && end > part.start) return null;
    const shift = part.start >= end ? next.length - text.length : 0;
    result =
      result.slice(0, part.start + shift) +
      part.token +
      result.slice(part.end + shift);
  }
  const count =
    result.match(/\{(Name|Title|Company|Product|Show)\}/g)?.length ?? 0;
  return count === parts.filter((p) => p.key).length ? result : null;
}
export function literalRange(view, start, end) {
  const spans = view.parts.filter((p) => p.key);
  if (end > start)
    return spans.some((p) => start < p.end && end > p.start)
      ? null
      : { start, end };
  const gaps = [];
  let pos = 0;
  for (const p of spans.concat({ start: view.text.length })) {
    const piece = view.text.slice(pos, p.start);
    if (piece.trim().length > 3)
      gaps.push({
        start: pos + piece.length - piece.trimStart().length,
        end: p.start - piece.length + piece.trimEnd().length,
      });
    pos = p.end;
  }
  return (
    gaps.find((p) => p.start <= start && start < p.end) ??
    gaps.sort((a, b) => b.end - b.start - a.end + a.start)[0]
  );
}
