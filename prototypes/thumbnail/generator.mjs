import { build } from "esbuild";
import { fileURLToPath } from "node:url";
const source = new URL("../../../thumbnail_decoupled/", import.meta.url);
export async function generatorMiddleware(assets) {
  const bundle = (name) =>
    build({
      entryPoints: [
        fileURLToPath(new URL("frontend/src/" + name + ".ts", source)),
      ],
      bundle: true,
      write: false,
      format: "esm",
      platform: "browser",
    });
  for (const name of [
    "huddle",
    "huddle_interviews",
    "product",
    "interviews_with_sponsor",
    "spotlight_with_sponsor",
  ])
    assets["assets/" + name + ".png"] = "assets/" + name + ".png";
  for (const name of ["red", "red_new", "orange"])
    assets["background_variants/background_" + name + ".jpg"] =
      "background_variants/background_" + name + ".jpg";
  for (const name of [
    "Axiforma-Black.ttf",
    "Axiforma-Medium.ttf",
    "HelveticaLTStd-Bold.otf",
    "HelveticaLTStd-Roman.otf",
  ])
    assets["fonts/" + name] = "fonts/" + name;
  return async (req, res, next) => {
    if (
      !["/generator-credits.js", "/generator-renderer.js"].includes(
        req.url.split("?")[0],
      )
    )
      return next();
    const result = await bundle(
      req.url.startsWith("/generator-credits.js") ? "lowerThird" : "render",
    );
    res.setHeader("Content-Type", "text/javascript");
    res.end(result.outputFiles[0].contents);
  };
}
