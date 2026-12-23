// Convert a visible edit to literal spans. Structured references never pass through a text parser.
export function replaceLiteral(body, values, next) {
  const old = values.join("");
  if (old === next) return body;
  let left = 0,
    right = old.length,
    end = next.length;
  while (left < right && left < end && old[left] === next[left]) left++;
  while (right > left && end > left && old[right - 1] === next[end - 1]) {
    right--;
    end--;
  }
  const output = [];
  const push = (v) => {
    if (typeof v === "string" && typeof output.at(-1) === "string")
      output[output.length - 1] += v;
    else if (v) output.push(v);
  };
  let cursor = 0,
    inserted = false;
  for (let i = 0; i < body.length; i++) {
    const part = body[i],
      start = cursor;
    cursor += values[i].length;
    if (cursor <= left) {
      push(part);
      continue;
    }
    if (typeof part !== "string" && start < right) return null;
    if (start < left) push(part.slice(0, left - start));
    if (!inserted) {
      push(next.slice(left, end));
      inserted = true;
    }
    if (start >= right) push(part);
    else if (cursor > right) push(part.slice(right - start));
  }
  if (!inserted) push(next.slice(left, end));
  return output.length ? output : [""];
}
// Remove one occurrence, leaving the source and any other references intact.
export function removeField(body, index) {
  if (!body[index] || typeof body[index] === "string") return body;
  const next = body.slice();
  next.splice(index, 1);
  if (typeof next[index - 1] === "string" && typeof next[index] === "string")
    next.splice(index - 1, 2, next[index - 1] + next[index]);
  return next.length ? next : [""];
}
// Snap a caret inside a protected reference to its end.
export function insertField(body, values, caret, field) {
  let end = 0;
  for (const [i, part] of body.entries()) {
    const start = end;
    end += values[i].length;
    if (caret > end) continue;
    const offset = caret - start;
    const parts =
      typeof part === "string"
        ? [part.slice(0, offset), field, part.slice(offset)].filter(Boolean)
        : offset
          ? [part, field]
          : [field, part];
    return [...body.slice(0, i), ...parts, ...body.slice(i + 1)];
  }
  return [...body, field];
}
