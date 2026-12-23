import { paintTitle } from "./typography";
import { makeMask } from "./mask";

const library = "/generator-credits.js";
let credits;
let fonts;
const images = new Map();
function image(url) {
  if (!url) return;
  if (!images.has(url)) {
    if (images.size >= 12) images.delete(images.keys().next().value);
    const img = new Image();
    img.src = url;
    images.set(
      url,
      img
        .decode()
        .then(() => img)
        .catch((e) => {
          images.delete(url);
          throw e;
        }),
    );
  }
  return images.get(url);
}
function layer(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c.getContext("2d");
}
function same(a, b) {
  return a?.length === b.length && b.every((x, i) => a[i] === x);
}
function drawCover(ctx, img) {
  const s = Math.max(960 / img.width, 540 / img.height),
    w = Math.round(img.width * s),
    h = Math.round(img.height * s);
  ctx.drawImage(
    img,
    Math.round((960 - w) / 2),
    Math.round((540 - h) / 2),
    w,
    h,
  );
}
function drawLogo(ctx, img) {
  const scale = Math.min(1, 55 / img.height),
    w = Math.round(img.width * scale);
  const h = Math.round(img.height * scale);
  ctx.drawImage(img, 930 - w, 18, w, h);
  return { left: 930 - w, top: 18, width: w, height: h };
}

// Each editor owns one portrait buffer and one flattened background.
// Text changes never decode the photo or recompute the blur.
export function createPainter() {
  let mask,
    maskKey,
    flipped,
    flippedSource,
    photo,
    base,
    baseKey,
    revision = 0,
    frameKey,
    logoBox,
    layout;
  const stats = { masks: 0, backgrounds: 0, frames: 0 };
  async function draw(canvas, s) {
    const token = ++revision;
    const product = s.rawMode === "Product";
    const key = [
      s.backgroundUrl,
      s.logoUrl,
      s.headshotUrl,
      s.productUrl,
      s.headshotFlipped,
      s.offsetX,
      s.offsetY,
      s.headshotScale,
      s.productScale,
    ];
    const scale = Math.max(1, window.devicePixelRatio || 1);
    const full = [
      ...key,
      scale,
      s.headline,
      s.subtitle,
      s.company,
      s.guestName,
      s.jobTitle,
      s.editing,
    ];
    if (same(frameKey, full)) return layout;
    credits ??= import(/* @vite-ignore */ library);
    fonts ??= Promise.all(
      [
        "800 48px 'Axiforma Black'",
        "600 28px 'Axiforma Medium'",
        "400 45px 'Helvetica LT Std'",
        "700 45px 'Helvetica LT Std'",
      ].map((f) => document.fonts.load(f)),
    );
    const [{ drawLowerThird }] = await Promise.all([credits, fonts]);
    const rebuild =
      !same(baseKey, key) || base?.canvas.width !== Math.floor(1920 * scale);
    if (rebuild) {
      const [bg, logo, src] = await Promise.all([
        image(s.backgroundUrl),
        image(s.logoUrl),
        image(product ? s.productUrl : s.headshotUrl),
      ]);
      if (token !== revision) return;
      if (!base || base.canvas.width !== Math.floor(1920 * scale))
        base = layer(1920 * scale, 1080 * scale);
      base.setTransform(2 * scale, 0, 0, 2 * scale, 0, 0);
      drawCover(base, bg);
      if (src) {
        const fw = product ? 530 : 360;
        const zoom = product
          ? (540 / src.height) * Math.max(1, s.productScale)
          : Math.max(fw / src.width, 540 / src.height) * 1.15 * s.headshotScale;
        const w = Math.round(src.width * zoom),
          h = Math.round(src.height * zoom);
        const cx = Math.round((fw - w) / 2) - s.offsetX,
          cy = Math.round((540 - h) / 2);
        const x = product ? cx : Math.max(fw - w, Math.min(0, cx));
        const y = product
          ? cy
          : h > 540
            ? Math.max(540 - h, Math.min(0, cy - s.offsetY))
            : cy - Math.max(-210, Math.min(210, s.offsetY));
        if (maskKey !== product) {
          mask = makeMask(product);
          maskKey = product;
          stats.masks++;
        }
        if (!photo || photo.canvas.width !== fw * 2)
          photo = layer(fw * 2, 1080);
        photo.clearRect(0, 0, fw * 2, 1080);
        // Mirror at native size before scaling, matching generator sampling.
        if (s.headshotFlipped && flippedSource !== src) {
          const mirror = layer(src.naturalWidth, src.naturalHeight);
          mirror.translate(src.naturalWidth, 0);
          mirror.scale(-1, 1);
          mirror.drawImage(src, 0, 0, src.naturalWidth, src.naturalHeight);
          flipped = mirror.canvas;
          flippedSource = src;
        }
        photo.drawImage(
          s.headshotFlipped ? flipped : src,
          2 * x,
          2 * y,
          2 * w,
          2 * h,
        );
        mask(photo, 2 * x, 2 * y, 2 * w, 2 * h);
        base.drawImage(photo.canvas, 0, 0, fw, 540);
      }
      logoBox = drawLogo(base, logo);
      stats.backgrounds++;
      baseKey = key;
    }
    if (token !== revision) return;
    const ctx = canvas.getContext("2d");
    if (
      canvas.width !== base.canvas.width ||
      canvas.height !== base.canvas.height
    ) {
      canvas.width = base.canvas.width;
      canvas.height = base.canvas.height;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(base.canvas, 0, 0);
    ctx.setTransform(2 * scale, 0, 0, 2 * scale, 0, 0);
    // Use the actual glyph positions, including automatic title wrapping and
    // the generator's fit-to-width credit sizes. Only the active run is hidden.
    layout = { logo: logoBox };
    if (s.headshotUrl || s.productUrl)
      layout.portrait = {
        left: 2,
        top: 2,
        width: product ? 393 : 355,
        height: 536,
      };
    const textContext = new Proxy(ctx, {
      get(c, k) {
        if (k === "fillText")
          return (text, x, y) => {
            const lower = c.textBaseline === "alphabetic";
            const unit = lower ? 0.5 : 1;
            const font = Number(c.font.match(/([\d.]+)px/)[1]) * unit;
            const part = lower
              ? c.font.startsWith("700") || c.font.startsWith("bold")
                ? "company"
                : s.guestName && !layout.name
                  ? "name"
                  : "role"
              : c.font.includes("Black")
                ? "title"
                : "sub";
            const metrics = c.measureText(text);
            if (text.trim() !== "•") {
              const left = x * unit;
              const top = lower ? y * unit - font * 0.87 : y;
              const previous = layout[part];
              const width = Math.min(
                957 - left,
                Math.max(metrics.width * unit, previous?.width || 0, 15),
              );
              const h = lower ? font * 1.05 : font;
              layout[part] = {
                left,
                top: previous?.top ?? top,
                width,
                height: top + h - (previous?.top ?? top),
                font,
                lines: (previous?.lines || 0) + 1,
              };
            }
            if (s.editing !== part || text.trim() === "•")
              c.fillText(text, x, y);
          };
        const val = c[k];
        return typeof val === "function" ? val.bind(c) : val;
      },
      set(c, k, value) {
        c[k] = value;
        return true;
      },
    });
    paintTitle(textContext, s);
    if (!product) drawLowerThird(textContext, s);
    frameKey = full;
    stats.frames++;
    return layout;
  }
  return {
    draw,
    stats,
    cancel() {
      revision++;
    },
  };
}
