import { portraitLayers } from "./identity";
import type { PreviewState } from "./render";

type Run = { text: string; bold?: boolean };
type Row = { name: string; title: string; company: string };

function guestRows(state: PreviewState): Row[] {
  const identity = state.identity;
  if (!identity)
    return [
      { name: state.guestName, title: state.jobTitle, company: state.company },
    ];
  if (!identity.people.length) {
    return identity.companies
      .filter((c) => state.companiesVisible?.[c.id] !== false && c.name.trim())
      .map((c) => ({ name: "", title: "", company: c.name.trim() }));
  }
  // Never regroup rows by company after the editor has arranged the stack.
  // Credit a shared company on the last visible guest who displays it.
  const rows: Row[] = [];
  const credits = new Map<string, Row>();
  for (const person of portraitLayers(identity, state.portraits ?? {})) {
    const settings = state.portraits?.[person.id];
    const name = settings?.showName === false ? "" : person.name.trim();
    const title =
      settings?.showTitle === false ? "" : person.title?.trim() || "";
    if (!name && !title) continue;
    const row = { name, title, company: "" };
    rows.push(row);
    if (
      settings?.showCompany ??
      state.companiesVisible?.[person.company_id] !== false
    )
      credits.set(person.company_id, row);
  }
  for (const company of identity.companies) {
    const row = credits.get(company.id);
    if (row) row.company = company.name.trim();
  }
  return rows;
}

// Coordinates are in the original artwork's pixel space. The opaque centre
// covers the old JPEG divider while the left edge blends into either backdrop.
function paintBand(ctx: CanvasRenderingContext2D, state: PreviewState) {
  const vertical = state.orientation === "vertical";
  const width = vertical ? 1080 : 1920;
  const top = vertical ? 1436 : 843;
  const bottom = vertical ? 1747 : 1024;
  const divider = vertical ? 58 : 909;
  const start = vertical ? 0 : 656;
  const sx = state.width / width;
  const sy = state.height / (vertical ? 1920 : 1080);
  state.bounds?.(
    "credits",
    start * sx,
    top * sy,
    (width - start) * sx,
    (bottom - top) * sy,
  );
  const gradient = (colors: [number, string][]) => {
    const g = ctx.createLinearGradient(start, 0, width, 0);
    for (const [stop, color] of colors) g.addColorStop(stop, color);
    return g;
  };
  ctx.fillStyle = gradient(
    vertical
      ? [
          [0, "#152231"],
          [0.17, "#0e1822"],
          [1, "#101d2a"],
        ]
      : [
          [0, "#0b111800"],
          [0.09, "#0b11186b"],
          [0.19, "#0c1118"],
          [0.42, "#0b141e"],
          [0.7, "#101c28"],
          [1, "#1c2c3f"],
        ],
  );
  ctx.fillRect(start, top, width - start, bottom - top);
  ctx.fillStyle = gradient(
    vertical
      ? [
          [0, "#304967"],
          [0.5, "#3b638a"],
          [1, "#335779"],
        ]
      : [
          [0, "#2f455900"],
          [0.2, "#29394e"],
          [0.6, "#2c5175"],
          [1, "#253c53"],
        ],
  );
  ctx.fillRect(start, top, width - start, 5);
  ctx.fillStyle = gradient(
    vertical
      ? [
          [0, "#405e7e"],
          [0.5, "#45759d"],
          [1, "#36597d"],
        ]
      : [
          [0, "#63849c00"],
          [0.2, "#56748d"],
          [0.55, "#406487"],
          [1, "#263f59"],
        ],
  );
  ctx.fillRect(start, bottom - 5, width - start, 5);
  const inset = vertical ? 38 : 24;
  ctx.fillStyle = "#8298a9";
  ctx.fillRect(divider - 1, top + inset, 3, bottom - top - inset * 2);
  return (top + bottom) / 2;
}

function joined(...parts: Run[]) {
  const runs: Run[] = [];
  for (const part of parts) {
    if (!part.text) continue;
    if (runs.length) runs.push({ text: " • " });
    runs.push({ ...part, text: part.text.toUpperCase() });
  }
  return runs;
}

export function drawLowerThird(
  ctx: CanvasRenderingContext2D,
  state: PreviewState,
) {
  const vertical = state.orientation === "vertical";
  const width = vertical ? 1080 : 1920;
  const x = vertical ? 92 : 938;
  const available = width - x - 42;
  ctx.save();
  ctx.scale(state.width / width, state.height / (vertical ? 1920 : 1080));
  const centre = paintBand(ctx, state);
  const rows = guestRows(state).filter((r) => r.name || r.title || r.company);
  const lines: { runs: Run[]; size: number; gap: number }[] = [];
  const paired = rows.length <= 2;
  for (const row of rows) {
    const name = { text: row.name, bold: rows.length > 1 };
    const title = { text: row.title };
    const company = { text: row.company, bold: true };
    const size = rows.length === 1 ? (vertical ? 64 : 45) : vertical ? 53 : 34;
    if (paired && name.text) lines.push({ runs: joined(name), size, gap: 0 });
    const runs = paired ? joined(title, company) : joined(name, title, company);
    if (runs.length)
      lines.push({
        runs,
        size: paired && name.bold && name.text ? size * 0.86 : size,
        gap: 0,
      });
    if (lines.length) lines[lines.length - 1].gap = vertical ? 16 : 8;
  }
  const font = (run: Run, size: number) => {
    ctx.font =
      (run.bold ? "700 " : "400 ") + size + "px 'Helvetica LT Std', sans-serif";
  };
  const measure = (runs: Run[], size: number) =>
    runs.reduce((sum, r) => {
      font(r, size);
      return sum + ctx.measureText(r.text).width;
    }, 0);
  const height = lines.reduce(
    (sum, l, i) => sum + l.size * 1.08 + (i === lines.length - 1 ? 0 : l.gap),
    0,
  );
  const fit = Math.min(1, (vertical ? 248 : 148) / Math.max(1, height));
  let y = centre - (height * fit) / 2;
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#fff";
  for (const line of lines) {
    const size = Math.min(
      line.size * fit,
      (line.size * available) / Math.max(1, measure(line.runs, line.size)),
    );
    let left = x;
    const baseline = y + line.size * fit * 0.54 + size * 0.36;
    for (const run of line.runs) {
      font(run, size);
      if (state.drawText !== false) ctx.fillText(run.text, left, baseline);
      left += ctx.measureText(run.text).width;
    }
    y += (line.size * 1.08 + line.gap) * fit;
  }
  ctx.restore();
}
