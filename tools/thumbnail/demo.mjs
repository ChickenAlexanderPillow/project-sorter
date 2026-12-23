import { createServer } from "node:http";
import { build } from "esbuild";
import { fixture } from "./fixture.mjs";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
const { create } = fixture(),
  { call, file, client } = create();
call("approve", call("approvalStatus"));
const token = randomUUID();
const smoke = process.env.PEPPER_FIXTURE_SMOKE
  ? `<script>
if(window.__TAURI_INTERNALS__){
const wait=ms=>new Promise(ok=>setTimeout(ok,ms))
async function until(test){for(let i=0;i<120;i++){if(test())return;await wait(200)}throw Error(document.body.innerText.slice(0,350))}
async function check(){
await until(()=>document.querySelector('canvas')?.width===1920)
await wait(500)
const button=name=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent===name)
button('Description').click();await until(()=>document.querySelectorAll('mark').length===6)
button('Transcript').click();await until(()=>document.querySelector('video')?.readyState>=1)
button('Artwork').click();await until(()=>document.querySelector('.nt-publish'))
button('Publish').click();await until(()=>button('Publish final'))
button('Publish final').click();await until(()=>document.body.innerText.includes('Published'))
return 'WebView2 artwork, linked fields, video metadata and package verified'
}
check().catch(e=>String(e)).then(result=>fetch('/check-${token}',{method:'POST',body:result}))
}
</script>`
  : "";

const { outputFiles } = await build({
  stdin: {
    contents:
      'import React from "react";import {createRoot} from "react-dom/client";import {ThumbnailEditor} from "./src/thumbnail/Editor.jsx";createRoot(document.getElementById("root")).render(React.createElement(ThumbnailEditor,{advanced:true,clientPath:' +
      JSON.stringify(client) +
      ',...(window.__TAURI_INTERNALS__?{}:{videoUrl:"/clean.mp4",transport:async request=>{const r=await fetch("/' +
      token +
      '",{method:"POST",body:JSON.stringify(request)});if(!r.ok)throw Error(await r.text());return r.json()}})}))',
    resolveDir: process.cwd(),
  },
  bundle: true,
  external: ["/thumbnail/*", "/fonts/*"],
  define: { "import.meta.env": "undefined" },
  write: false,
  outfile: "demo.js",
});
createServer(async (req, res) => {
  if (smoke && req.url === "/check-" + token) {
    for await (const b of req) console.log(String(b));
    res.end();
    return;
  }
  if (req.url === "/") {
    res.setHeader("Content-Type", "text/html");
    res.end(
      "<!doctype html><meta charset=utf-8><style>body{color:#eee;background:#222;font:14px Arial;margin:30px auto;max-width:1240px}*{box-sizing:border-box}</style><link rel=stylesheet href=/demo.css><div id=root></div><script src=/demo.js></script>" +
        smoke,
    );
  } else if (/^\/demo\.(css|js)$/.test(req.url)) {
    res.setHeader(
      "Content-Type",
      req.url.endsWith("js") ? "text/javascript" : "text/css",
    );
    res.end(
      outputFiles.find((f) => f.path.endsWith(req.url.slice(1))).contents,
    );
  } else if (
    /^\/thumbnail\/[\w-]+\.(jpg|png|ttf|otf)$/.test(req.url) &&
    fs.existsSync("public" + req.url)
  ) {
    fs.createReadStream("public" + req.url).pipe(res);
  } else if (req.url === "/fonts/manrope/Manrope-Variable.ttf") {
    fs.createReadStream("public" + req.url).pipe(res);
  } else if (req.url === "/clean.mp4") {
    res.setHeader("Content-Type", "video/mp4");
    fs.createReadStream(file).pipe(res);
  } else if (req.url === "/" + token && req.method === "POST") {
    try {
      let raw = "";
      for await (const b of req) raw += b;
      const q = JSON.parse(raw);
      res.end(JSON.stringify(call(q.action, q)));
    } catch (e) {
      res.statusCode = 400;
      res.end(e.message);
    }
  } else {
    res.statusCode = 404;
    res.end();
  }
}).listen(Number(process.env.PORT || 5221), "127.0.0.1", () =>
  console.log(client, "http://127.0.0.1:" + (process.env.PORT || 5221) + "/"),
);
