// Frame pixels, independent of the editor's CSS width. Preserve compositing
// order: flattening these passes into a single alpha mask changes rounding.
type Paint = CanvasRenderingContext2D;
const height = 1080;
function surface(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c.getContext("2d")!;
}
function fade(
  c: Paint,
  x: number,
  y: number,
  endX: number,
  endY: number,
  start = 0,
  end = 1,
) {
  const g = c.createLinearGradient(x, y, endX, endY);
  g.addColorStop(0, "rgba(0,0,0," + start + ")");
  g.addColorStop(1, "rgba(0,0,0," + end + ")");
  return g;
}
function blurred(src: Paint, radius: number) {
  const c = surface(src.canvas.width, src.canvas.height);
  c.filter = "blur(" + radius + "px)";
  c.drawImage(src.canvas, 0, 0);
  return c.canvas;
}
function strip(w: number, h: number, top?: number) {
  const c = surface(w, h);
  c.fillStyle = fade(c, 0, 0, w, 0);
  c.fillRect(0, 0, w, h);
  if (top !== undefined) {
    c.globalCompositeOperation = "destination-in";
    c.fillStyle = fade(c, 0, 0, 0, h, top);
    c.fillRect(0, 0, w, h);
  }
  return c.canvas;
}
function portrait(width: number) {
  const corner = surface(width, height);
  const x = width / 2 + 40;
  corner.fillStyle = "rgba(0,0,0,0.5)";
  corner.beginPath();
  corner.moveTo(width, height);
  corner.lineTo(x, height);
  corner.lineTo(x, height - 280);
  corner.closePath();
  corner.fill();
  const triangle = blurred(corner, 70);
  const side = strip(width * 0.3, height, 0.35);
  const bottom = strip(width / 2, 308, 0);
  const soft = blurred(strip(80, height).getContext("2d")!, 16);
  const edge = strip(64, height);
  return (ctx: Paint) => {
    ctx.save();
    ctx.globalCompositeOperation = "destination-out";
    ctx.drawImage(triangle, 0, 0);
    ctx.drawImage(side, width - side.width, 0);
    ctx.drawImage(bottom, width - bottom.width, height - bottom.height);
    ctx.fillStyle = "#000";
    ctx.fillRect(width - 12, height - 308, 12, 308);
    ctx.drawImage(soft, width - 80, 0);
    ctx.fillStyle = fade(ctx, width - 10, 0, width, 0);
    ctx.fillRect(width - 10, 0, 10, height);
    ctx.drawImage(edge, width - 64, 0);
    ctx.restore();
  };
}
export function makeMask(product: boolean, group = false) {
  const width = product ? 1060 : 720;
  const corner = product || group ? null : portrait(width);
  const bounds = surface(width, height);
  const feather = product ? 212 : 216;
  return (ctx: Paint, x: number, y: number, w: number, h: number) => {
    corner?.(ctx);
    ctx.save();
    ctx.globalCompositeOperation = "destination-in";
    if (product) {
      ctx.fillStyle = fade(ctx, 0, 0, feather, 0);
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = fade(ctx, 0, 0, 0, 240);
      ctx.fillRect(0, 0, width, height);
    }
    // The image edge moves independently of the fixed frame edge.
    bounds.clearRect(0, 0, width, height);
    bounds.fillStyle = "#000";
    bounds.fillRect(x, y, w, h);
    const left = Math.max(0, x + w - feather);
    bounds.fillStyle = fade(bounds, left, 0, x + w, 0, 1, 0);
    bounds.fillRect(left, y, feather, h);
    ctx.drawImage(bounds.canvas, 0, 0);
    if (product) {
      ctx.fillStyle = fade(ctx, 742, 0, width, 0, 1, 0);
      ctx.fillRect(0, 0, width, height);
    }
    ctx.restore();
  };
}
