import { createServer } from "vite";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL(".", import.meta.url));
const redesign = process.argv.includes("--redesign");
const assets = {
  "spotlight.png": "assets/huddle.png",
  "product.png": "assets/product.png",
  "digitain.webp":
    "headshots/project-11-sbc-lisbon-2026-digitain-exhibitor-03-exports-0da93944.webp",
  "face.webp":
    "headshots/project-03-exports-audio-kambi-huddle-final-audio-64458aee.webp",
  "brand.png": "assets/huddle_interviews.png",
  "bold.ttf": "fonts/Axiforma-Black.ttf",
  ...Object.fromEntries(
    ["red_new", "orange", "teal_old"].map((name) => [
      name + ".jpg",
      "background_variants/background_" + name + ".jpg",
    ]),
  ),
};
await (await import("./prepare.mjs")).prepare();
const middleware = await (
  await import("./generator.mjs")
).generatorMiddleware(assets);
const server = await createServer({
  root,
  configFile: false,
  publicDir: false,
  server: { host: "127.0.0.1", port: redesign ? 5199 : 5198, strictPort: true },
  cacheDir: redesign
    ? "../../node_modules/.vite-thumb-alt"
    : "../../node_modules/.vite",
  define: { __REDESIGN__: JSON.stringify(redesign) },
  plugins: [
    {
      name: "local-samples",
      configureServer(s) {
        s.middlewares.use(middleware);
        s.middlewares.use(async (req, res, next) => {
          const key = req.url.slice(1);
          const path =
            key === "icon.png"
              ? "../../public/pepper-icon.png"
              : key === "manrope.ttf"
                ? "../../public/fonts/manrope/Manrope-Variable.ttf"
                : Object.hasOwn(assets, key)
                  ? "../../../thumbnail_decoupled/" + assets[key]
                  : null;
          if (!path) return next();
          try {
            const data = await readFile(new URL(path, import.meta.url));
            res.setHeader(
              "Content-Type",
              key.endsWith(".otf")
                ? "font/otf"
                : key.endsWith(".ttf")
                  ? "font/ttf"
                  : "image/" + key.split(".").pop(),
            );
            res.end(data);
          } catch {
            res.writeHead(404).end();
          }
        });
      },
    },
  ],
});
await server.listen();
server.printUrls();
