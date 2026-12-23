// Generator typography at its standard 960 x 540 preview scale.
function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

// Port of compute_headline_style (roughly) for Axiforma Black
export function computeHeadlineStyle(textLen: number, scale: number) {
  const MIN_CHARS = 12,
    MAX_CHARS = 48;
  const MIN_SIZE = 86,
    MAX_SIZE = 135;
  const MIN_GAP = 2,
    MAX_GAP = 10;
  let t = (textLen - MIN_CHARS) / (MAX_CHARS - MIN_CHARS);
  t = clamp(isFinite(t) ? t : 0, 0, 1);
  const sizeUnscaled = Math.round(MAX_SIZE - t * (MAX_SIZE - MIN_SIZE));
  const gapUnscaled = Math.round(MAX_GAP - t * (MAX_GAP - MIN_GAP));
  return {
    size: Math.floor(sizeUnscaled * scale),
    gap: Math.floor(gapUnscaled * scale),
  };
}

function splitForcedHeadline(raw: string): string[] {
  // Accept markers: literal "\\n" sequence or "//". Input is uppercased by caller.
  if (!raw) return [];
  const parts: string[] = [];
  let i = 0;
  let buf = "";
  while (i < raw.length) {
    const a = raw[i];
    const b = raw[i + 1];
    if (a === "\\" && b === "N") {
      if (buf.trim()) parts.push(buf.trim());
      buf = "";
      i += 2;
      continue;
    }
    if (a === "/" && b === "/") {
      if (buf.trim()) parts.push(buf.trim());
      buf = "";
      i += 2;
      continue;
    }
    buf += a;
    i += 1;
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts;
}

function wrapWordsToLines(
  ctx: CanvasRenderingContext2D,
  words: string[],
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const trial = (cur ? cur + " " : "") + w;
    if (ctx.measureText(trial).width <= maxWidth) {
      cur = trial;
    } else {
      if (cur) lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function chooseTwoLineSplit(
  ctx: CanvasRenderingContext2D,
  words: string[],
  maxWidth: number,
): [string, string] | null {
  // Find a word boundary split into exactly 2 lines that fits the box
  // Choose the split that minimizes the max line width (more balanced)
  let best: [string, string] | null = null;
  let bestScore = Infinity;
  for (let i = 1; i < words.length; i++) {
    const left = words.slice(0, i).join(" ");
    const right = words.slice(i).join(" ");
    const w1 = ctx.measureText(left).width;
    const w2 = ctx.measureText(right).width;
    if (w1 <= maxWidth && w2 <= maxWidth) {
      const score = Math.max(w1, w2);
      if (score < bestScore) {
        bestScore = score;
        best = [left, right];
      }
    }
  }
  return best;
}

function fitHeadlineToBox(
  ctx: CanvasRenderingContext2D,
  text: string,
  fontFamily: string,
  startSize: number,
  niceMinSize: number,
  hardFloorSize: number,
  boxW: number,
  maxLines = 3,
) {
  const words = (text || "").toUpperCase().split(/\s+/).filter(Boolean);
  const trySize = (sz: number) => {
    ctx.font = `${sz}px '${fontFamily}'`;
    const lines = wrapWordsToLines(ctx, words, boxW);
    const ok = lines.every((l) => ctx.measureText(l).width <= boxW);
    return { sz, lines, ok };
  };

  // Stage A: prefer fewer lines first within [niceMinSize, startSize]
  for (let target = 1; target <= maxLines; target++) {
    for (let s = startSize; s >= niceMinSize; s -= 2) {
      const r = trySize(s);
      if (r.ok && r.lines.length <= target) return r;
    }
  }
  // Stage B: allow shrinking to hard floor
  for (let target = 1; target <= maxLines; target++) {
    for (let s = niceMinSize - 2; s >= hardFloorSize; s -= 2) {
      const r = trySize(s);
      if (r.ok && r.lines.length <= target) return r;
    }
  }
  // Fallback to hard floor
  return trySize(Math.max(hardFloorSize, 8));
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
) {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const trial = (cur ? cur + " " : "") + w;
    if (ctx.measureText(trial).width <= maxWidth) {
      cur = trial;
    } else {
      if (cur) lines.push(cur);
      cur = w;
      if (lines.length >= maxLines) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  // Widow avoidance for subtitles: prefer not to leave a single word on the last line
  if (maxLines >= 2 && lines.length >= 2) {
    const lastIdx = lines.length - 1;
    const lastWords = lines[lastIdx].split(/\s+/).filter(Boolean);
    if (lastWords.length === 1) {
      // Try to pull a word from the previous line(s) to balance
      for (let i = lastIdx - 1; i >= 0; i--) {
        const prevWords = lines[i].split(/\s+/).filter(Boolean);
        if (prevWords.length <= 1) break;
        const moved = prevWords.pop() as string;
        const newPrev = prevWords.join(" ");
        const newLast = (moved + " " + lines[lastIdx]).trim();
        if (
          ctx.measureText(newPrev).width <= maxWidth &&
          ctx.measureText(newLast).width <= maxWidth
        ) {
          lines[i] = newPrev;
          lines[lastIdx] = newLast;
          break;
        } else {
          // put it back and stop trying further up
          break;
        }
      }
    }
  }
  return lines.slice(0, maxLines);
}

export function paintTitle(
  ctx: CanvasRenderingContext2D,
  state: {
    headline: string;
    subtitle: string;
    company: string;
    mode: string;
    rawMode: string;
    drawText: boolean;
  },
) {
  const width = 960,
    rawMode = state.rawMode;
  const scale = width / 1920;
  const titleX = Math.round(803 * scale);
  const titleY = Math.round(275 * scale);
  const titleBoxW = Math.round((1920 - 803 - 100) * scale);
  // Handle explicit headline breaks
  const headlineRaw = (state.headline || "").toUpperCase();
  const forced = splitForcedHeadline(headlineRaw);
  const headlineLenForHeuristic = forced.length
    ? forced.join(" ").length
    : headlineRaw.length;
  const { size: targetSize, gap: targetGap } = computeHeadlineStyle(
    headlineLenForHeuristic,
    scale,
  );
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "top";
  const MAX_TITLE = Math.round(135 * scale);
  const NICE_MIN = Math.round(86 * scale);
  const HARD_FLOOR = Math.round(48 * scale);
  let titleSize = 0;
  let titleLines: string[] = [];
  if (forced.length > 0) {
    // Uniformly shrink until all forced lines fit the box
    let s = Math.min(MAX_TITLE, Math.max(NICE_MIN, targetSize));
    const trySize = (sz: number) => {
      ctx.font = `${sz}px 'Axiforma Black'`;
      return forced.every((ln) => ctx.measureText(ln).width <= titleBoxW);
    };
    while (s >= HARD_FLOOR && !trySize(s)) s -= 2;
    if (s < HARD_FLOOR) s = HARD_FLOOR;
    titleSize = s;
    titleLines = forced;
  } else {
    const fitted = fitHeadlineToBox(
      ctx,
      state.headline || "",
      "Axiforma Black",
      Math.min(MAX_TITLE, Math.max(NICE_MIN, targetSize)),
      NICE_MIN,
      HARD_FLOOR,
      titleBoxW,
      3,
    );
    titleSize = fitted.sz;
    titleLines = fitted.lines;
  }
  // Enforce minimum of two lines when possible (never split words)
  if (titleLines.length === 1) {
    const words = (state.headline || "")
      .toUpperCase()
      .split(/\s+/)
      .filter(Boolean);
    if (words.length >= 2) {
      ctx.font = `${titleSize}px 'Axiforma Black'`;
      const split = chooseTwoLineSplit(ctx, words, titleBoxW);
      if (split) {
        titleLines = [split[0], split[1]];
        // Maximize font size now that we have two fixed lines
        let s = titleSize;
        const fits = (sz: number) => {
          ctx.font = `${sz}px 'Axiforma Black'`;
          return (
            ctx.measureText(titleLines[0]).width <= titleBoxW &&
            ctx.measureText(titleLines[1]).width <= titleBoxW
          );
        };
        while (s + 2 <= MAX_TITLE && fits(s + 2)) s += 2;
        titleSize = s;
      }
    }
  }
  // Line gap proportional to target vs final
  const lineGap = Math.max(
    2,
    Math.round((targetGap / Math.max(targetSize, 1)) * titleSize),
  );
  let y = titleY;
  if (state.drawText !== false) {
    ctx.font = `${titleSize}px 'Axiforma Black'`;
    for (let i = 0; i < titleLines.length; i++) {
      if (i > 0) y += titleSize + lineGap;
      ctx.fillText(titleLines[i], titleX, y);
    }
  } else {
    // Reserve space even when not drawing text so subtitle placement matches
    for (let i = 1; i < titleLines.length; i++) {
      y += titleSize + lineGap;
    }
  }

  // Subtitle gradient box and text
  const subX = Math.round(830 * scale);
  const subBoxW = Math.round((1920 - 830) * scale);
  const subFont = Math.round(62 * scale);
  ctx.font = `${subFont}px 'Axiforma Medium'`;
  const subLines = wrapText(
    ctx,
    (rawMode === "Product"
      ? state.company
      : state.subtitle || ""
    ).toUpperCase(),
    subBoxW - Math.round(20 * scale),
    2,
  );
  if (subLines.length) {
    const subTop = y + titleSize + Math.round(10 * scale);
    const padX = Math.round(20 * scale);
    const padY = Math.round(12 * scale);
    const lineGap = Math.round(2 * scale);
    const boxH =
      subLines.length * subFont + (subLines.length - 1) * lineGap + 2 * padY;
    // Gradient left->right
    const grad = ctx.createLinearGradient(
      subX - padX,
      subTop - padY,
      width,
      subTop - padY,
    );
    if (rawMode === "Product") {
      // Product uses the previous Exhibitor orange gradient
      grad.addColorStop(0, "#ef7a44ff");
      grad.addColorStop(1, "#f97316");
    } else if (state.mode === "Exhibitor") {
      // Exhibitor is more red now
      grad.addColorStop(0, "rgb(220,38,38)");
      grad.addColorStop(1, "rgb(239,68,68)");
    } else {
      grad.addColorStop(0, "rgb(0,102,204)");
      grad.addColorStop(1, "rgb(0,204,255)");
    }
    ctx.fillStyle = grad;
    ctx.fillRect(subX - padX, subTop - padY, width - (subX - padX), boxH);
    if (state.drawText !== false) {
      ctx.fillStyle = "#fff";
      for (let i = 0; i < subLines.length; i++) {
        const yy = subTop + i * (subFont + lineGap);
        ctx.fillText(subLines[i], subX, yy);
      }
    }
  }
  return {
    subtitleY:
      (y + titleSize + Math.round(10 * scale) - Math.round(12 * scale)) / 540,
  };
}
