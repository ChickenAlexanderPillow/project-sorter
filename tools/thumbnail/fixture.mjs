import fs from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { worker } from "../../src-tauri/resources/media-tools/thumbnail.mjs";
export const sha = (file) =>
  createHash("sha256").update(fs.readFileSync(file)).digest("hex");
function json(file, obj) {
  fs.mkdirSync(dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj));
}
export function fixture() {
  const root = fs.mkdtempSync(join(tmpdir(), "pepper-editor-"));
  json(join(root, ".pepper/native-thumbnail.json"), {
    id: randomUUID(),
    fixture: true,
    since: "2026-01-01",
  });
  const identity = {
    companies: [
      { id: "a", name: "O'Reilly Media" },
      { id: "b", name: "North" },
    ],
    people: [
      { id: "p", name: "Alex Lee", title: "Director", company_id: "a" },
      { id: "q", name: "Alex Lee", title: "Producer", company_id: "b" },
    ],
  };
  function create(project = "2_ICE_2026", type = "HUDDLE") {
    const client = join(root, project, "Sample_" + type);
    json(join(client, ".pepper-client.json"), { identity, paid: true });
    const exports = join(client, "03_EXPORTS");
    function commit(version = 1, freq = 440, color = "teal") {
      const filename = "Sample_V" + version + ".mp4",
        file = join(exports, "APPROVAL/PENDING", filename);
      fs.mkdirSync(dirname(file), { recursive: true });
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=" + color + ":s=480x270:d=4",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=" + freq + ":duration=4",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        file,
      ]);
      const manifest = join(
        exports,
        "APPROVAL/JSON",
        filename + ".review.json",
      );
      json(manifest, {
        source_path: filename,
        source_sha256: sha(file),
        output_sha256: "fixture",
      });
      json(join(exports, "_state/approval-watcher.json"), {
        processed: {
          sample: {
            pending_source: file,
            manifest,
            output_sha256: "fixture",
            processed_at: new Date().toISOString(),
          },
        },
      });
      const wav = join(root, "mock.wav");
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-y",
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
        wav,
      ]);
      json(join(root, ".pepper/fixtures", sha(wav) + ".json"), {
        title: "Inside broadcasting",
        sub: "Live from the studio",
        segments: [{ time: 1, text: "Opening remarks" }],
        chapters: [
          { time: 1, label: "Introduction", passage: "Opening remarks" },
        ],
      });
      return file;
    }
    const file = commit();
    return {
      client,
      commit,
      file,
      call: (action, args = {}) =>
        worker(client, { session: "A", advanced: true, action, ...args }),
    };
  }
  return { root, create, identity };
}
