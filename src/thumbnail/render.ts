import { makeMask } from "./mask";
const masks: ReturnType<typeof makeMask>[] = [];
const composites = new WeakMap<
  HTMLCanvasElement,
  { key: unknown[]; image: HTMLCanvasElement }
>();
import { portraitLayers } from "./identity";
import { drawLowerThird } from "./lowerThird";
import {
  type Identity,
  type Portraits,
  type CompanyVisibility,
} from "./identity";
export type PreviewState = {
  bounds?: (part: string, x: number, y: number, w: number, h: number) => void;
  identity?: Identity | null;
  portraits?: Portraits;
  companiesVisible?: CompanyVisibility;
  width: number;
  height: number;
  mode: "Interviews" | "Exhibitor";
  rawMode?: "Interviews" | "Exhibitor" | "Product";
  orientation?: "horizontal" | "vertical";
  backgroundUrl: string;
  headshotUrl?: string | null;
  headshotSource?: HTMLCanvasElement;
  productUrl?: string | null;
  productScale?: number; // Product-only: multiplicative scale factor
  headshotScale?: number; // Headshot-only: multiplicative scale factor

  brightness: number;
  headline: string;
  subtitle: string;
  guestName: string;
  jobTitle: string;
  company: string;
  offsetX?: number;
  offsetY?: number;
  drawText?: boolean;
  headshotFlipped?: boolean;
  logoUrl?: string;
};

// Vertical layout tuning knobs
// Adjust this to raise/lower the default headshot position in vertical.
// Negative moves up; positive moves down. Units are canvas pixels for 1080x1920.
export const VERTICAL_DEFAULT_CENTER_SHIFT = -160;
// Modest zoom boosts to allow greater panning latitude when users drag the headshot
const PAN_BOOST_HORIZONTAL = 1.15; // 15% zoom beyond cover-fit for horizontal
const PAN_BOOST_VERTICAL = 1.08; // 8% zoom beyond fit-to-width for vertical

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

async function ensureFonts() {
  try {
    // Attempt to load custom fonts so canvas measures are accurate
    await (document as any).fonts?.load("800 48px 'Axiforma Black'");
    await (document as any).fonts?.load("600 28px 'Axiforma Medium'");
    await document.fonts.load("400 45px 'Helvetica LT Std'");
    await document.fonts.load("700 45px 'Helvetica LT Std'");
  } catch {}
}

const imgCache = new Map<string, HTMLImageElement>();

type HeadshotSource = HTMLImageElement | HTMLCanvasElement;
const flippedCache = new Map<string, HTMLCanvasElement>();

function getSourceDimensions(src: HeadshotSource) {
  if ("naturalWidth" in src) {
    const img = src as HTMLImageElement;
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
    };
  }
  const canvas = src as HTMLCanvasElement;
  return { width: canvas.width, height: canvas.height };
}

async function loadHeadshotSource(
  url: string,
  flipped: boolean,
): Promise<HeadshotSource> {
  const base = await loadImage(url);
  if (!flipped) return base;
  const key = `${url}::flip`;
  const cached = flippedCache.get(key);
  if (cached) return cached;
  const { width, height } = getSourceDimensions(base);
  if (!width || !height) return base;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return base;
  ctx.translate(width, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(base, 0, 0, width, height);
  flippedCache.set(key, canvas);
  return canvas;
}

type PortraitLayer = { id: string; mask: HTMLCanvasElement };
type Cutout = {
  image: HeadshotSource;
  x: number;
  y: number;
  width: number;
  height: number;
};
type PortraitFrame = {
  layers: PortraitLayer[];
  composite?: HTMLCanvasElement;
  left: number;
  top: number;
  width: number;
  height: number;
  clipRight: number;
  clipBottom: number;
};
const portraitFrames = new WeakMap<HTMLCanvasElement, PortraitFrame>();

// The overlay uses the same masked pixels as the picker, separate from JPEG output.
export function highlightPortrait(
  canvas: HTMLCanvasElement,
  overlay: HTMLCanvasElement,
  id?: string,
) {
  if (overlay.width !== canvas.width) overlay.width = canvas.width;
  if (overlay.height !== canvas.height) overlay.height = canvas.height;
  const ctx = overlay.getContext("2d")!;
  ctx.clearRect(0, 0, overlay.width, overlay.height);
  const frame = portraitFrames.get(canvas);
  if (!frame || !id) return;
  const index = frame.layers.findIndex((layer) => layer.id === id);
  if (index < 0) return;
  ctx.save();
  for (const layer of frame.layers.slice(index)) {
    ctx.drawImage(
      layer.mask,
      frame.left * canvas.width,
      frame.top * canvas.height,
      frame.width * canvas.width,
      frame.height * canvas.height,
    );
    ctx.globalCompositeOperation = "destination-out";
  }
  if (frame.composite) {
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(frame.composite, 0, 0);
  }
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = "#72c4ef";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.restore();
}

export function pickPortrait(
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
) {
  const frame = portraitFrames.get(canvas);
  if (!frame) return;
  const rect = canvas.getBoundingClientRect();
  const u = (clientX - rect.left) / rect.width;
  const v = (clientY - rect.top) / rect.height;
  if (u < 0 || v < 0 || u >= frame.clipRight || v >= frame.clipBottom) return;
  const x = (u - frame.left) / frame.width;
  const y = (v - frame.top) / frame.height;
  if (x < 0 || x >= 1 || y < 0 || y >= 1) return;
  const visible = (mask: HTMLCanvasElement, x: number, y: number) =>
    mask
      .getContext("2d")!
      .getImageData(
        Math.floor(x * mask.width),
        Math.floor(y * mask.height),
        1,
        1,
      ).data[3] >= 32;
  if (frame.composite && !visible(frame.composite, u / frame.clipRight, v))
    return;
  for (let i = frame.layers.length - 1; i >= 0; i--) {
    const layer = frame.layers[i];
    if (visible(layer.mask, x, y))
      return {
        id: layer.id,
        width: frame.width * rect.width,
        height: frame.height * rect.height,
      };
  }
}

const renderVersions = new WeakMap<HTMLCanvasElement, number>();

export async function drawPreview(
  canvas: HTMLCanvasElement,
  state: PreviewState,
) {
  const { width, height } = state;
  const orientation = state.orientation || "horizontal";
  if (!canvas) return;
  const version = (renderVersions.get(canvas) || 0) + 1;
  renderVersions.set(canvas, version);
  const current = () => renderVersions.get(canvas) === version;
  // HiDPI crispness + full-resolution backing store (1920x1080 or 1080x1920)
  // Keep preview and delivered JPEG dimensions identical across display scales.
  const dpr = 1;
  const baseW = orientation === "vertical" ? 1080 : 1920;
  const baseH = orientation === "vertical" ? 1920 : 1080;
  if (canvas.width !== baseW * dpr) canvas.width = baseW * dpr;
  if (canvas.height !== baseH * dpr) canvas.height = baseH * dpr;
  const ctx = canvas.getContext("2d")!;
  // Map logical preview coordinates (width x height) to full base resolution
  const sx = (baseW / Math.max(1, width)) * dpr;
  const sy = (baseH / Math.max(1, height)) * dpr;
  ctx.setTransform(sx, 0, 0, sy, 0, 0);
  await ensureFonts();
  if (!current()) return;

  // Keep the flattened image and the hit-test layers through text edits.
  const key = [
    width,
    height,
    orientation,
    state.rawMode,
    state.backgroundUrl,
    state.identity,
    state.portraits,
    !!state.bounds,
    state.headshotSource,
    state.headshotUrl,
    state.productUrl,
    state.headshotScale,
    state.productScale,
    state.brightness,
    state.headshotFlipped,
    state.offsetX,
    state.offsetY,
  ];
  const previous = composites.get(canvas);
  if (previous && previous.key.every((item, i) => item === key[i])) {
    ctx.drawImage(previous.image, 0, 0, width, height);
  } else {
    composites.delete(canvas);
    // Draw background (cover fit)
    const effectiveBgUrl =
      orientation === "vertical"
        ? "/thumbnail/vertical.jpg"
        : state.backgroundUrl;
    const bg = await loadImage(effectiveBgUrl);
    if (!current()) return;
    const groupIdentity =
      state.identity &&
      (state.identity.companies.length > 1 || state.identity.people.length > 1);
    const layers: PortraitLayer[] = [];
    if (groupIdentity && state.rawMode !== "Product") {
      const composed = await composeHeadshots(state, layers);
      if (!current()) return;
      state = {
        ...state,
        headshotUrl: undefined,
        headshotSource: composed,
        headshotScale:
          1 /
          (orientation === "vertical"
            ? PAN_BOOST_VERTICAL
            : PAN_BOOST_HORIZONTAL),
        headshotFlipped: false,
      };
    }
    // Keep the last complete frame visible while loading portrait layers.
    portraitFrames.delete(canvas);
    ctx.clearRect(0, 0, width, height);
    try {
      const bw = bg.naturalWidth || bg.width;
      const bh = bg.naturalHeight || bg.height;
      const s = Math.max(width / bw, height / bh);
      const dw = Math.round(bw * s);
      const dh = Math.round(bh * s);
      const dx = Math.round((width - dw) / 2);
      const dy = Math.round((height - dh) / 2);
      ctx.drawImage(bg, dx, dy, dw, dh);
    } catch {
      ctx.drawImage(bg, 0, 0, width, height);
    }

    if (
      state.identity?.companies.length &&
      !groupIdentity &&
      state.rawMode !== "Product"
    ) {
      const person = state.identity.people[0],
        company = state.identity.companies[0];
      const settings = person ? state.portraits?.[person.id] : undefined;
      state = {
        ...state,
        guestName: settings?.showName === false ? "" : person?.name || "",
        jobTitle: settings?.showTitle === false ? "" : person?.title || "",
        company:
          state.companiesVisible?.[company.id] === false ? "" : company.name,
        headshotUrl:
          settings?.showHeadshot === false
            ? undefined
            : settings?.headshotUrl || state.headshotUrl,
        headshotScale: settings?.scale ?? state.headshotScale,
        headshotFlipped: settings?.flip ?? state.headshotFlipped,
        offsetX:
          settings?.x !== undefined
            ? -settings.x * width * 0.375
            : state.offsetX,
        offsetY:
          settings?.y !== undefined ? -settings.y * height : state.offsetY,
      };
    }

    // Draw headshot or product image
    const useProduct =
      state.rawMode === "Product" && orientation !== "vertical";
    const imageUrl = useProduct ? state.productUrl : state.headshotUrl;
    if (imageUrl || state.headshotSource) {
      try {
        const hs =
          state.headshotSource ||
          (await loadHeadshotSource(imageUrl!, !!state.headshotFlipped));
        if (!current()) return;
        const { width: sW, height: sH } = getSourceDimensions(hs);
        const headshotScale = Math.max(0.25, state.headshotScale ?? 1);
        if (orientation === "vertical") {
          // VERTICAL HEADSHOT LAYOUT (adjust here):
          // - Fit sides: scale image to full canvas width
          // - Vertical placement: bottom aligned by default; offsetY pans
          // You can tweak VERTICAL_DEFAULT_CENTER_SHIFT to raise/lower the default position.
          const centerShift = VERTICAL_DEFAULT_CENTER_SHIFT; // pixels; positive pushes image down, negative up
          const scale = (width / sW) * PAN_BOOST_VERTICAL * headshotScale;
          const dw = Math.round(sW * scale); // equals width
          const dh = Math.round(sH * scale);
          const drawX = 0; // fill full width; horizontal pan disabled to avoid exposing edges
          const offY = Math.round(state.offsetY || 0);
          let drawY = Math.round(height - dh + centerShift) - offY;
          // Allow vertical panning but prevent the bottom edge from rising above the canvas bottom
          const minY = height - dh;
          const softCap = Math.round(320 * (height / 1080));
          drawY = Math.max(minY, Math.min(minY + softCap, drawY));
          // Keep the front row above the vertical name band.
          if (state.headshotSource)
            drawY = Math.round((152 * width) / 1080) - offY;
          // End the portrait under the opaque band so it cannot reappear below it.
          const cropH =
            state.rawMode === "Product"
              ? height
              : Math.round((height * 1600) / 1920);
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 0, width, cropH);
          ctx.clip();
          ctx.drawImage(hs, drawX, drawY, dw, dh);
          ctx.restore();
        } else {
          const isProduct = useProduct;
          // In Product mode, extend the image area to exactly half the thumbnail width (960px @ 1920 base)
          // Product: widen frame by ~100px and span full height to allow horizontal-only pan

          const fw = Math.round((isProduct ? 960 + 100 : 720) * (width / 1920));
          const fh = height;
          const x = 0;
          const y = 0;
          // In this branch, orientation is guaranteed to be horizontal.
          const pixelScaleX = 1920 / Math.max(1, width);
          const pixelScaleY = 1080 / Math.max(1, height);
          const off = document.createElement("canvas");
          off.width = Math.max(1, Math.round(fw * pixelScaleX));
          off.height = Math.max(1, Math.round(fh * pixelScaleY));
          const oc = off.getContext("2d", {
            willReadFrequently: !!state.bounds,
          })!;
          if (state.brightness && state.brightness !== 1) {
            oc.filter = `brightness(${state.brightness})`;
          }
          // Product: do not crop; contain-fit inside the frame, allow free panning (clipped by frame)
          // Other modes: keep cover-fit with clamped panning
          const PAN = isProduct ? 1 : PAN_BOOST_HORIZONTAL;
          const productScale = Math.max(1, state.productScale ?? 1);
          const userScale = isProduct ? productScale : headshotScale;
          // Always scale product to canvas height; allow zoom via productScale
          const scale =
            (isProduct ? fh / sH : Math.max(fw / sW, fh / sH)) *
            PAN *
            userScale;
          const dw = Math.round(sW * scale);
          const dh = Math.round(sH * scale);
          const offX = Math.round(state.offsetX || 0);
          // Disable vertical panning for Product; keep centered vertically
          const offY = isProduct ? 0 : Math.round(state.offsetY || 0);
          let drawX = Math.round((fw - dw) / 2) - offX;
          let drawY = Math.round((fh - dh) / 2) - (isProduct ? 0 : offY);
          if (!isProduct) {
            const minX = fw - dw;
            const minY = fh - dh;
            drawX = Math.max(minX, Math.min(0, drawX));
            // Allow vertical panning in all cases.
            if (dh > fh) {
              drawY = Math.max(minY, Math.min(0, drawY));
            } else {
              const centerY = Math.round((fh - dh) / 2);
              const softCap = Math.round(420 * (height / 1080));
              const minClampY = centerY - softCap;
              const maxClampY = centerY + softCap;
              drawY = Math.max(minClampY, Math.min(maxClampY, drawY));
            }
          }
          oc.drawImage(
            hs,
            Math.round(drawX * pixelScaleX),
            Math.round(drawY * pixelScaleY),
            Math.round(dw * pixelScaleX),
            Math.round(dh * pixelScaleY),
          );
          const group = !!state.headshotSource && !isProduct;
          if (group) {
            const fade = oc.createLinearGradient(
              off.width - 92,
              0,
              off.width,
              0,
            );
            fade.addColorStop(0, "#000");
            fade.addColorStop(1, "#0000");
            oc.save();
            oc.globalCompositeOperation = "destination-in";
            oc.fillStyle = fade;
            oc.fillRect(0, 0, off.width, off.height);
            oc.restore();
          }
          const index = group ? 2 : isProduct ? 1 : 0;
          const apply = (masks[index] ??= makeMask(isProduct, group));
          apply(
            oc,
            Math.round(drawX * pixelScaleX),
            Math.round(drawY * pixelScaleY),
            Math.round(dw * pixelScaleX),
            Math.round(dh * pixelScaleY),
          );
          ctx.drawImage(off, x, y, fw, fh);
          if (state.bounds) {
            const id = isProduct ? "product" : state.identity?.people[0]?.id;
            if (group || id)
              portraitFrames.set(canvas, {
                layers: group ? layers : [{ id: id!, mask: off }],
                composite: group ? off : undefined,
                left: group ? drawX / width : 0,
                top: group ? drawY / height : 0,
                width: (group ? dw : fw) / width,
                height: (group ? dh : fh) / height,
                clipRight: fw / width,
                clipBottom: 1,
              });
          }
        }
      } catch {}
    }

    const image = previous?.image ?? document.createElement("canvas");
    image.width = canvas.width;
    image.height = canvas.height;
    image.getContext("2d")!.drawImage(canvas, 0, 0);
    composites.set(canvas, { key, image });
  }
  const rawMode = state.rawMode || state.mode;

  // Draw logo
  if (state.logoUrl) {
    try {
      const logo = await loadImage(state.logoUrl);
      if (!current()) return;
      const scaleW = orientation === "vertical" ? width / 1080 : width / 1920;
      const posY =
        orientation === "vertical"
          ? Math.round(40 * scaleW)
          : Math.round(35 * scaleW);
      const maxH = Math.round(
        (orientation === "vertical" ? Math.round(120 * 1.25) : 110) * scaleW,
      );
      const lw = logo.naturalWidth || logo.width;
      const lh = logo.naturalHeight || logo.height;
      const ratio = Math.min(1, maxH / lh);
      const dw = Math.round(lw * ratio);
      const dh = Math.round(lh * ratio);
      const isSponsoredInterviews =
        state.mode === "Interviews" &&
        state.logoUrl?.includes("interviews_with_sponsor");
      const isInterviews =
        state.mode === "Interviews" && state.logoUrl?.includes("interviews");
      const shouldRightAlign =
        orientation !== "vertical" &&
        (rawMode === "Product" ||
          state.mode === "Exhibitor" ||
          isSponsoredInterviews ||
          isInterviews);
      const marginX = Math.round(60 * scaleW);
      const posX =
        orientation === "vertical"
          ? Math.round((width - dw) / 2)
          : shouldRightAlign
            ? Math.round(width - dw - marginX)
            : marginX;
      ctx.drawImage(logo, posX, posY, dw, dh);
      state.bounds?.("logo", posX, posY, dw, dh);
    } catch {}
  }
  if (orientation === "vertical") {
    if (rawMode !== "Product") drawLowerThird(ctx, state);
    return;
  }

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

  state.bounds?.(
    "title",
    titleX,
    titleY,
    width - titleX,
    Math.max(titleSize, y + titleSize - titleY),
  );
  // Subtitle gradient box and text
  const subX = Math.round(830 * scale);
  const subBoxW = Math.round((1920 - 830) * scale);
  const subFont = Math.round(62 * scale);
  ctx.font = `${subFont}px 'Axiforma Medium'`;
  const subLines = wrapText(
    ctx,
    (state.subtitle || "").toUpperCase(),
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
    state.bounds?.(
      "sub",
      subX - padX,
      subTop - padY,
      width - subX + padX,
      boxH,
    );
    ctx.fillRect(subX - padX, subTop - padY, width - (subX - padX), boxH);
    if (state.drawText !== false) {
      ctx.fillStyle = "#fff";
      for (let i = 0; i < subLines.length; i++) {
        const yy = subTop + i * (subFont + lineGap);
        ctx.fillText(subLines[i], subX, yy);
      }
    }
  }

  if (rawMode !== "Product") drawLowerThird(ctx, state);
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (imgCache.has(url)) {
      return resolve(imgCache.get(url)!);
    }
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      imgCache.set(url, img);
      resolve(img);
    };
    img.onerror = reject;
    img.src = url;
  });
}

// Estimate the centre and width of the upper silhouette once per cutout.
// A bust and a waist-up shot should have comparable scale in the same stack.
type Silhouette = { centre: number; top: number; span: number };
const silhouettes = new WeakMap<HeadshotSource, Silhouette>();
function upperSilhouette(image: HeadshotSource): Silhouette {
  const cached = silhouettes.get(image);
  if (cached) return cached;
  const { width, height } = getSourceDimensions(image);
  const sample = document.createElement("canvas");
  sample.width = 128;
  sample.height = Math.min(
    256,
    Math.max(1, Math.round((128 * height) / width)),
  );
  const ctx = sample.getContext("2d")!;
  ctx.drawImage(image, 0, 0, 128, sample.height);
  const pixels = ctx.getImageData(0, 0, 128, sample.height).data;
  let top = -1;
  const bounds = [];
  for (let y = 0; y < sample.height; y++) {
    let left = 128,
      right = -1;
    for (let x = 0; x < 128; x++) {
      if (pixels[(y * 128 + x) * 4 + 3] < 150) continue;
      left = Math.min(left, x);
      right = x;
    }
    if (right - left < 6) continue;
    if (top < 0) top = y;
    if (y - top > 28) break;
    if (y - top >= 14)
      bounds.push({
        centre: (left + right + 1) / 256,
        span: (right - left + 1) / 128,
      });
  }
  bounds.sort((a, b) => a.span - b.span);
  const result = {
    ...(bounds[Math.floor(bounds.length / 2)] ?? { centre: 0.5, span: 0.5 }),
    top: Math.max(0, top) / sample.height,
  };
  silhouettes.set(image, result);
  return result;
}

// Back to front, within the original 720px portrait frame.
const stackPositions: Record<number, number[][]> = {
  1: [[360, 60, 0]],
  2: [
    [185, 90, 318],
    [495, 254, 322],
  ],
  3: [
    [200, 68, 272],
    [506, 146, 272],
    [330, 484, 300],
  ],
  4: [
    [186, 56, 259],
    [475, 97, 254],
    [159, 470, 269],
    [469, 521, 272],
  ],
};

async function composeHeadshots(
  state: PreviewState,
  layers: PortraitLayer[],
): Promise<HTMLCanvasElement | undefined> {
  const identity = state.identity!;
  const ordered = identity.companies.flatMap((c) =>
    identity.people.filter((p) => p.company_id === c.id),
  );
  const photos = await Promise.all(
    ordered.map(async (person) => {
      const settings = state.portraits?.[person.id];
      if (!settings?.headshotUrl || settings.showHeadshot === false)
        return null;
      try {
        const image = await loadHeadshotSource(
          settings.headshotUrl,
          Boolean(settings.flip),
        );
        return { image, settings, id: person.id };
      } catch {
        return null;
      }
    }),
  );
  const visible = photos.filter((photo) => photo !== null);
  if (!visible.length) return undefined;
  const canvas = document.createElement("canvas");
  canvas.width = 720;
  canvas.height = 1080;
  const ctx = canvas.getContext("2d")!;
  // Placement stays anchored to the original guest slot even when layers move.
  const slots = visible.map((photo) => photo.id);
  const order = portraitLayers(identity, state.portraits ?? {}).map(
    (p) => p.id,
  );
  visible.sort((a, b) => order.indexOf(b.id) - order.indexOf(a.id));
  visible.forEach(({ image, settings, id }, index) => {
    const i = slots.indexOf(id);
    const { width: sw, height: sh } = getSourceDimensions(image);
    const [centre, baseTop, baseTarget] = stackPositions[visible.length][i];
    const compact = state.orientation === "vertical" && visible.length >= 3;
    const top = compact ? baseTop * 0.84 : baseTop;
    const target = compact ? baseTarget * 0.89 : baseTarget;
    const shape = upperSilhouette(image);
    const dw =
      (target ? clamp(target / shape.span, 340, 990) : 720) *
      (settings.scale ?? 1);
    const dh = (sh * dw) / sw;
    const vertical = state.orientation === "vertical";
    const dx = vertical ? (settings.verticalX ?? settings.x) : settings.x;
    const dy = vertical ? (settings.verticalY ?? settings.y) : settings.y;
    const x = centre - shape.centre * dw + (dx ?? 0) * 720;
    const y = top - shape.top * dh + (dy ?? 0) * 1080;
    const layer = document.createElement("canvas");
    layer.width = canvas.width;
    layer.height = canvas.height;
    paintCutout(
      layer.getContext("2d", { willReadFrequently: !!state.bounds })!,
      {
        image,
        x,
        y,
        width: dw,
        height: dh,
      },
    );
    if (state.bounds) layers.push({ id, mask: layer });
    ctx.save();
    if (index > 0) {
      ctx.shadowColor = "rgba(1, 9, 18, .48)";
      ctx.shadowBlur = 24;
      ctx.shadowOffsetX = -6;
      ctx.shadowOffsetY = 8;
    }
    ctx.drawImage(layer, 0, 0);
    ctx.restore();
  });
  return canvas;
}

// Paint in crop coordinates so the same mask can be sampled on pointer-down.
// The ellipse rounds the bottom corners without softening the facial features.
function paintCutout(ctx: CanvasRenderingContext2D, layer: Cutout) {
  const { image, x, y, width, height } = layer;
  ctx.save();
  ctx.translate(x, y);
  ctx.drawImage(image, 0, 0, width, height);
  ctx.globalCompositeOperation = "destination-in";
  const edge = Math.min(68, width * 0.13);
  const sides = ctx.createLinearGradient(0, 0, width, 0);
  sides.addColorStop(0, "#0000");
  sides.addColorStop(edge / width, "#000");
  sides.addColorStop(1 - edge / width, "#000");
  sides.addColorStop(1, "#0000");
  ctx.fillStyle = sides;
  ctx.fillRect(0, 0, width, height);
  if (y + height * 0.58 < 1080) {
    ctx.translate(width * 0.5, height * 0.38);
    ctx.scale(width * 0.72, height * 0.62);
    const fade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    fade.addColorStop(0, "#000");
    fade.addColorStop(0.58, "#000");
    fade.addColorStop(0.68, "rgba(0,0,0,.95)");
    fade.addColorStop(0.81, "rgba(0,0,0,.55)");
    fade.addColorStop(0.94, "rgba(0,0,0,.06)");
    fade.addColorStop(1, "#0000");
    ctx.fillStyle = fade;
    ctx.fillRect(-1, -1, 2, 2);
  }
  ctx.restore();
}
