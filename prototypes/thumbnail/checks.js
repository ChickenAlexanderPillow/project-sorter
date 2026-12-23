import "./generator.css";
import { createPainter } from "./painter";
const out = document.querySelector("#out");
const canvas = () => document.createElement("canvas");
async function run() {
  const url = "/generator-renderer.js";
  const { drawPreview } = await import(/* @vite-ignore */ url);
  const a = canvas(),
    b = canvas(),
    p = createPainter();
  const first = {
    width: 960,
    height: 540,
    orientation: "horizontal",
    mode: "Interviews",
    rawMode: "Interviews",
    backgroundUrl: "/background_variants/background_red_new.jpg",
    logoUrl: "/assets/huddle_interviews.png",
    headshotUrl: "/face.webp",
    headline: "The Future of AI-First // Sportsbook Trading",
    subtitle: "Reflecting on the World Cup",
    company: "Kambi",
    guestName: "Oliver Lamb",
    jobTitle: "SVP Trading & Risk",
    headshotScale: 1,
    productScale: 1,
    headshotFlipped: false,
    offsetX: -49,
    offsetY: -201,
    brightness: 1,
    drawText: true,
  };
  const cases = {
    interview: {},
    text: { headline: "Behind the scenes" },
    drag: { offsetX: 30, offsetY: 102 },
    scale: { headshotScale: 0.75 },
    hidden: { headshotUrl: undefined },
    flip: { headshotFlipped: true },
    sponsored: { logoUrl: "/assets/interviews_with_sponsor.png" },
    exhibitor: {
      mode: "Exhibitor",
      rawMode: "Exhibitor",
      headshotUrl: "/digitain.webp",
      logoUrl: "/assets/huddle.png",
      backgroundUrl: "/background_variants/background_red.jpg",
      headline: "The World Cup Traffic Test",
      subtitle: "Digitain at SBC Summit",
      company: "Digitain",
      guestName: "Hmayak Arakelyan",
      jobTitle: "Deputy Chief Commercial Officer for Europe & Africa",
      offsetX: -39,
      offsetY: -276,
      headshotScale: 0.94,
    },
    product: {
      mode: "Exhibitor",
      rawMode: "Product",
      productUrl: "/device.svg",
      logoUrl: "/assets/product.png",
      backgroundUrl: "/background_variants/background_orange.jpg",
      headline: "Live match centre",
      company: "Northstar",
      offsetX: 0,
      offsetY: 0,
    },
  };
  out.textContent = "";
  let failed = 0;
  for (const [name, changes] of Object.entries(cases)) {
    const s = { ...first, ...changes };
    await drawPreview(a, s);
    await p.draw(b, s);
    const pixels = (c) => {
      const copy = canvas();
      copy.width = c.width;
      copy.height = c.height;
      const ctx = copy.getContext("2d");
      ctx.drawImage(c, 0, 0);
      return ctx.getImageData(0, 0, c.width, c.height).data;
    };
    const x = pixels(a),
      y = pixels(b);
    let count = 0,
      max = 0,
      total = 0;
    for (let i = 0; i < x.length; i++)
      if (x[i] !== y[i]) {
        count++;
        const delta = Math.abs(x[i] - y[i]);
        total += delta;
        max = Math.max(max, delta);
      }
    if (count) failed++;
    out.textContent +=
      name +
      " channels different " +
      count +
      " max " +
      max +
      " mean " +
      (total / x.length).toFixed(5) +
      " " +
      JSON.stringify(p.stats) +
      "\n";
  }
  out.textContent += failed ? failed + " failed" : "All matched";
}
run().catch((e) => (out.textContent += e.stack));
