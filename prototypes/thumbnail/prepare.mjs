import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { readFile, writeFile, readdir, stat, rename } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const exec = promisify(execFile);
const dir = fileURLToPath(new URL("./media/", import.meta.url));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const ffmpeg = async (args) =>
  exec("ffmpeg", ["-v", "error", "-nostdin", "-y", ...args], {
    cwd: dir,
    windowsHide: true,
  });
// Only the local two-version fixture set is eligible. No workspace or API access.
export async function prepare() {
  if (!(await stat(dir).catch(() => null)))
    await exec(
      "powershell.exe",
      [
        "-NoProfile",
        "-File",
        fileURLToPath(new URL("fixtures.ps1", import.meta.url)),
      ],
      { windowsHide: true },
    );
  const files = (await readdir(dir))
    .filter((f) => /^(product|interview)-[12]\.mp4$/.test(f))
    .sort();
  if (files.length !== 4)
    throw Error("Run fixtures.ps1 to prepare the sample exports.");
  const lines = JSON.parse(
    await readFile(new URL("demo-lines.json", import.meta.url), "utf8"),
  );
  const entries = {};
  for (const file of files) {
    const [kind, rev] = file.slice(0, -4).split("-");
    const id = hash(await readFile(dir + file));
    const wav = id + ".wav";
    if (!(await stat(dir + wav).catch(() => null))) {
      await ffmpeg([
        "-i",
        file,
        "-map",
        "0:a:0",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-c:a",
        "pcm_s16le",
        wav + ".tmp.wav",
      ]);
      if (id !== hash(await readFile(dir + file)))
        throw Error("Export changed");
      await rename(dir + wav + ".tmp.wav", dir + wav);
    }
    const audio = await readFile(dir + wav);
    if (audio.length < 32000) throw Error("Missing sample audio");
    entries[kind + rev] = {
      id,
      audio: hash(audio),
      file,
      lines: lines[kind],
      times:
        rev === "1"
          ? ["00:00", "00:24", "00:36", "00:48"]
          : ["00:00", "00:12", "00:24", "00:36"],
    };
  }
  await writeFile(dir + "exports.json", JSON.stringify(entries));
}
