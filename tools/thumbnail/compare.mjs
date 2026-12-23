// Development-only comparison. Start prototypes/thumbnail/serve.mjs first.
import { build } from "esbuild";
import fs from "node:fs";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)(
  process.env.PW || "playwright-core",
);
const browser = await chromium.launch({ channel: "msedge" });
try {
  const p = await browser.newPage();
  await p.goto("http://127.0.0.1:5198/checks.html");
  await p.waitForFunction(() =>
    /All matched|failed/.test(document.body.innerText),
  );
  const bundle = await build({
    entryPoints: ["src/thumbnail/render.ts"],
    bundle: true,
    write: false,
    globalName: "NativeRenderer",
  });
  await p.addScriptTag({ content: bundle.outputFiles[0].text });
  const checks = fs
    .readFileSync("prototypes/thumbnail/checks.js", "utf8")
    .split("const out =")[1];
  const code = ("const out =" + checks)
    .replace("p = createPainter()", "p = {draw:NativeRenderer.drawPreview}")
    .replace(
      "interview: {},",
      String.raw`interview: {},
 group:{identity:{companies:[{id:'a',name:'Studio'}],people:['1','2','3','4'].map(id=>({id,name:'Guest '+id,company_id:'a',title:'Director'}))},portraits:Object.fromEntries(['1','2','3','4'].map(id=>[id,{headshotUrl:id%2?'/face.webp':'/digitain.webp'}]))},`,
    )
    .replace("run().catch", "window.comparison=run().catch");
  await p.addScriptTag({ content: code });
  await p.evaluate(() => window.comparison);
  const result = await p.innerText("#out");
  console.log(result);
  assert.match(result, /All matched/);
} finally {
  await browser.close();
}
