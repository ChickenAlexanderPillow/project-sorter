import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  headlineRequest,
  validateTitles,
  openingOffset,
  splitPoint,
  transcribe,
} from "../../src-tauri/resources/media-tools/editorial.mjs";
import { resolveCopy } from "../../src-tauri/resources/media-tools/copy.mjs";

const source = {
  companies: ["Example"],
  guests: ["Ann Lee"],
  event: "G2E",
  transcript: "Our new game is called Silver Harbor.",
  mode: "EXHIBITOR",
};
test("single structured request has only the correct mode's fields", () => {
  for (const mode of ["EXHIBITOR", "PRODUCT", "HUDDLE"]) {
    const request = headlineRequest({ ...source, mode });
    assert.equal(request.model, "gpt-5.4-mini");
    assert.equal(request.store, false);
    const list = request.text.format.schema.properties.headlines;
    assert.equal(list.maxItems, mode === "PRODUCT" ? 5 : 3);
    assert.equal(list.items.type, mode === "HUDDLE" ? "object" : "string");
    assert.equal(
      JSON.parse(request.input).show,
      mode === "EXHIBITOR" ? "G2E" : undefined,
    );
  }
  assert.throws(() => headlineRequest({ ...source, mode: "SOCIAL" }));
  assert.throws(() => headlineRequest({ ...source, event: "" }));
  assert.throws(() => headlineRequest({ ...source, transcript: " " }));
});
test("filter unsupported names, repetitions, incomplete pairs and invalid exhibitor copy", () => {
  const approved = "Bringing Live Casino to New Players";
  assert.deepEqual(
    validateTitles(source, [
      approved,
      approved.toUpperCase(),
      "Too Short",
      "An Example at the Gaming Stand",
      "Unlocking Growth in the New Year",
      "Five Words Including G2E Are Wrong",
    ]),
    [{ title: approved, sub: "" }],
  );
  assert.deepEqual(
    validateTitles({ ...source, mode: "PRODUCT" }, [
      "Silver",
      "Silver Harbor",
      "Example",
      "Harbor Royale",
    ]).map((x) => x.title),
    ["Silver", "Silver Harbor"],
  );
  const pair = {
    title: "Who pays the gaming tax?",
    sub: "The cost to smaller operators",
  };
  assert.deepEqual(
    validateTitles({ ...source, mode: "HUDDLE" }, [
      pair,
      { ...pair, title: "Ann Lee explains tax" },
      { title: "New game", sub: "" },
    ]),
    [{ title: "Who Pays the Gaming Tax?", sub: "The Cost to Smaller Operators" }],
  );
  assert.deepEqual(validateTitles({ ...source, mode: "HUDDLE" }, [
    { title: "AI in iGaming", sub: "A new era for live casino" },
  ]), [{ title: "AI in iGaming", sub: "A New Era for Live Casino" }]);
});
test("thumbnail credit and INFO share subtitle rules", () => {
  for (const [type, expected] of [
    ["EXHIBITOR", "Example at G2E"],
    ["PRODUCT", "Example"],
    ["HUDDLE", "Selected subtitle"],
  ]) {
    const d = {
      type,
      title: "Chosen title",
      sub: "Selected subtitle",
      identity: { companies: [{ name: "Example" }] },
      event: "G2E",
      body: [],
      chapters: [],
    };
    const copy = resolveCopy(d);
    assert.equal(copy.subtitle, expected);
    assert.ok(copy.info.includes("Chosen title - " + expected));
    assert.equal(resolveCopy({ ...d, manualSubtitle: true }).subtitle, d.sub);
  }
});
const ffmpeg = fileURLToPath(
  new URL("../../src-tauri/resources/approvals/ffmpeg.exe", import.meta.url),
);
test(
  "extract audio only and reuse a completed transcription by content",
  { skip: process.platform !== "win32" || !existsSync(ffmpeg) },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "pepper-editorial-test-"));
    try {
      let calls = 0;
      const file = join(dir, "clean.mp4");
      const mock = async (path, body) => {
        assert.equal(path, "audio/transcriptions");
        assert.equal(body.get("model"), "gpt-transcribe");
        assert.equal(body.get("file").type, "audio/wav");
        assert.equal(body.get("file").name, "speech.wav");
        return { text: "Speech " + ++calls };
      };
      for (const frequency of [400, 400, 600]) {
        execFileSync(
          ffmpeg,
          [
            "-v",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=" + frequency + ":duration=1",
            file,
          ],
          { windowsHide: true },
        );
        const result = await transcribe(
          file,
          "unused",
          join(dir, "cache"),
          mock,
        );
        assert.equal(
          result.transcript,
          frequency === 400 ? "Speech 1" : "Speech 2",
        );
      }
      assert.equal(calls, 2);
      const cache = join(dir, "cache");
      const refreshed = await transcribe(file, "unused", cache, mock, true);
      assert.equal(refreshed.transcript, "Speech 3");
      const cached = await transcribe(file, "unused", cache, mock);
      assert.equal(cached.transcript, refreshed.transcript);
      assert.equal(calls, 3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test("passages split at a real pause and keep the final partial passage intact", () => {
  const pcm = Buffer.alloc(25 * 32000, 45);
  pcm.fill(0, 13 * 32000, 13.5 * 32000);
  const time = splitPoint(pcm) / 16000;
  assert.ok(time > 13 && time < 13.5);
  assert.equal(splitPoint(pcm.subarray(0, 9000)), 4500);
});

test("opening cue skips silence and a click without moving immediate speech", () => {
  const pcm = Buffer.alloc(16000 * 2 * 4);
  pcm.writeInt16LE(30000, 100);
  pcm.fill(6, 16000 * 2 * 3);
  assert.equal(openingOffset(pcm), 3);
  assert.equal(openingOffset(pcm.subarray(16000 * 2 * 3)), 0);
});
