import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { join } from "node:path";
import { spawnSync, execFileSync } from "node:child_process";
import { fixture, sha } from "./fixture.mjs";
import { resolveCopy } from "../../src-tauri/resources/media-tools/copy.mjs";
import { run } from "../render-pool/thumbnail.mjs";
import { replaceLiteral } from "../../src/thumbnail/literal.mjs";

test("description edits preserve linked fields and reject edits across them", () => {
  const guest = { field: "Name", id: "a" };
  const firm = { field: "Company", id: "b", guest: "a" };
  const body = [guest, " at ", firm];
  const edit = next => replaceLiteral(body, ["Lee", " at ", "ACME"], next);
  assert.deepEqual(edit("Meet Lee at ACME"), ["Meet ", ...body]);
  assert.deepEqual(edit("Lee from ACME"), [guest, " from ", firm]);
  assert.deepEqual(edit("Lee at ACME."), [...body, "."]);
  assert.equal(edit("Lea at ACME"), null);
  assert.equal(edit("Lee at Other"), null);
  assert.equal(edit("LeME"), null);
});
test("only a successful draft save advances the client timestamp", () => {
  const { root, create } = fixture();
  const { call } = create();
  call("approve", call("approvalStatus"));
  const { d } = call("open");
  const dir = join(root, ".pepper/thumbnail-projects/v1/native");
  const head = join(dir, fs.readdirSync(dir)[0], "head.json");
  const savedTime = () => JSON.parse(fs.readFileSync(head, "utf8")).savedMs;
  assert.equal(savedTime(), undefined);
  const before = Date.now();
  const result = call("save", { rev: d.rev, d: { ...d, body: ["Updated description"] } });
  assert.ok(result.savedMs >= before && result.savedMs <= Date.now());
  assert.equal(savedTime(), result.savedMs);
  assert.throws(() => call("save", { rev: d.rev, d }), /Stale/);
  call("open");
  assert.equal(savedTime(), result.savedMs);
});
test("committed source, revisions, ownership, portraits, rollback and republish", async () => {
  const { root, create, identity } = fixture();
  const { client, call, file, commit } = create();
  const final = join(client, "04_FINAL");
  const inbox = join(root, ".pepper/render-pool/v1/thumbnail-inbox");
  fs.mkdirSync(inbox, { recursive: true });
  fs.writeFileSync(
    join(inbox, "native-" + "a".repeat(32) + ".json"),
    "2_ICE_2026/Sample_HUDDLE",
  );
  const approval = call("approvalStatus");
  assert.equal(approval.approved, false);
  assert.equal(call("prepare").skipped, true);
  const waiting = await run({ root, recovery: true });
  assert.equal(waiting.waiting, 1);
  assert.equal(waiting.completed, 0);
  assert.ok(!fs.existsSync(join(client, "03_EXPORTS/AUDIO")));
  assert.throws(() => call("open", { advanced: false }), /Approve the latest/);
  assert.throws(() => call("open", { advanced: true }), /Approve the latest/);
  assert.throws(() => call("approve", { ...approval, version: 2 }), /Approval changed/);
  call("approve", approval);
  assert.equal(call("approvalStatus").approved, true);
  assert.equal((await run({ root, recovery: true })).completed, 1);
  assert.deepEqual(fs.readdirSync(inbox), []);
  assert.equal((await run({ root, recovery: true })).completed, 1);
  call("prepare");
  let { d } = call("open");
  assert.equal(d.source, sha(file));
  assert.equal(d.event, "ICE Barcelona");
  assert.ok(d.sponsored);
  assert.equal(d.segments.length, 1);
  assert.equal(call("open").d.rev, d.rev);
  assert.ok(!fs.existsSync(final));
  const wav = join(client, "03_EXPORTS/AUDIO", d.source + ".wav");
  assert.equal(sha(wav), d.audio);
  const info = resolveCopy(d).info;
  assert.equal(
    resolveCopy({
      ...d,
      identity: { ...identity, people: identity.people.slice().reverse() },
    }).info,
    info,
  );
  assert.equal(call("open", { session: "B" }).mine, false);
  call("request", { session: "B" });
  call("release", { rev: d.rev });
  assert.throws(() => call("save", { rev: d.rev, d }), /Stale/);
  call("release", { session: "B", rev: d.rev });
  call("open");
  const original =
    "data:image/png;base64," +
    fs.readFileSync("public/thumbnail/product.png", "base64");
  const photo = (guest, extra = {}) =>
    call("library", {
      guest,
      rev: d.rev,
      original,
      confirm: true,
      expected: null,
      ...extra,
    });
  const a = photo("p").pin,
    b = photo("q").pin;
  assert.notEqual(a.person, b.person);
  assert.equal(photo("p", { expected: a.person }).pin.id, a.id);
  assert.throws(() => photo("p"), /link changed/);
  assert.equal(
    call("library", { list: true, guest: "p", rev: d.rev }).people.length,
    2,
  );
  const prior = d.rev;
  d = call("save", {
    rev: d.rev,
    d: { ...d, title: "Edited", photos: { p: a } },
  }).d;
  assert.throws(() => call("save", { rev: prior, d }), /Stale/);
  identity.companies[0].name = "Changed";
  const other = create("3_Lisbon_2026", "EXHIBITOR");
  other.call("approve", other.call("approvalStatus"));
  const second = other.call("open").d;
  assert.equal(resolveCopy(second).subtitle, "Changed & North at SBC Summit");
  assert.equal(
    other.call("library", {
      guest: "p",
      rev: second.rev,
      person: a.person,
      confirm: true,
      expected: null,
      asset: a.id,
    }).pin.sha,
    a.sha,
  );
  const productClient = create("G2E", "PRODUCT");
  productClient.call("approve", productClient.call("approvalStatus"));
  const product = productClient.call("open").d;
  const { frames } = productClient.call("frames");
  assert.equal(frames.length, 3);
  assert.ok(frames.every((f,i) => f.timestamp > (frames[i-1]?.timestamp ?? 0) &&
    f.timestamp < product.duration && f.image.startsWith("data:image/jpeg;base64,")));
  assert.deepEqual(productClient.call("frames").frames, frames);
  assert.throws(() => call("frames"), /Product video changed/);
  assert.equal(resolveCopy(product).subtitle, "Changed & North");
  const jpg =
    "data:image/jpeg;base64," +
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=s=1920x1080",
      "-frames:v",
      "1",
      "-f",
      "mjpeg",
      "pipe:1",
    ]).toString("base64");
  const publish = (failAt) =>
    call("publish", { rev: d.rev, jpeg: jpg, failAt });
  publish();
  const delivered = join(final, "Sample_HUDDLE_FINAL.mp4");
  assert.equal(sha(delivered), sha(file));
  fs.writeFileSync(join(final, "other.txt"), "keep");
  const next = commit(2, 660);
  assert.equal(call("approvalStatus").approved, false);
  assert.throws(() => call("approve", approval), /Approval changed/);
  assert.equal(call("prepare").skipped, true);
  assert.throws(() => call("open"), /Approve the latest/);
  assert.throws(() => publish(), /Approve the latest/);
  call("approve", call("approvalStatus"));
  assert.throws(() => publish(), /Stale/);
  d = call("open").d;
  assert.ok(d.review);
  assert.ok(d.chapters[0].unresolved);
  assert.equal(call("open", { compare: true }).before, file);
  assert.equal(d.title, "Edited");
  assert.equal(d.photos.p.sha, a.sha);
  assert.throws(() => publish(), /chapter/);
  d = call("save", {
    rev: d.rev,
    d: {
      ...d,
      review: false,
      chapters: d.chapters.map((c) => ({ ...c, unresolved: false })),
      title: "Second",
    },
  }).d;
  for (let i = 1; i <= 4; i++) {
    assert.throws(() => publish(i), /Simulated/);
    assert.equal(sha(delivered), sha(file));
    assert.match(
      fs.readFileSync(join(final, "INFO.txt"), "utf8"),
      /^#TITLE\nEdited/,
    );
  }
  // Exit from a real child after INFO is installed. No catch or finally runs.
  const interrupted = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import fs from "node:fs"
    import {syncBuiltinESMExports} from "node:module"
    import {worker} from "./src-tauri/resources/media-tools/thumbnail.mjs"
    const rename = fs.renameSync
    fs.renameSync = (a,b)=>{
      rename(a,b)
      if(b===process.argv[2])process.exit(71)
    }
    syncBuiltinESMExports()
    worker(process.argv[1],JSON.parse(fs.readFileSync(0,"utf8")))
  `,
      client,
      join(final, "INFO.txt"),
    ],
    {
      input: JSON.stringify({
        session: "A",
        action: "publish",
        rev: d.rev,
        jpeg: jpg,
      }),
      windowsHide: true,
    },
  );
  assert.equal(interrupted.status, 71, interrupted.stderr.toString());
  assert.ok(fs.existsSync(join(client, ".pepper-thumbnail-attempt.json")));
  assert.equal(call("open").d.rev, d.rev);
  assert.equal(sha(delivered), sha(file));
  assert.ok(!fs.existsSync(join(client, ".pepper-thumbnail-attempt.json")));
  publish();
  assert.equal(sha(delivered), sha(next));
  call("unpublish");
  assert.deepEqual(fs.readdirSync(final).sort(), ["_ARCHIVE", "other.txt"]);
  assert.equal(call("open").d.rev, d.rev);
  fs.appendFileSync(next, "corrupt");
  assert.throws(() => publish(), /changed/);
});
test("two worker processes merge new assets, reject stale links and recover after a disconnected share", async () => {
  const { root, create } = fixture(),
    first = create(),
    second = create("3_Lisbon");
  const clients = [first, second],
    person = crypto.randomUUID();
  const requests = clients.map((c) => {
    c.call("approve", c.call("approvalStatus"));
    const { rev } = c.call("open").d;
    c.call("library", {
      guest: "p",
      rev,
      confirm: true,
      person,
      expected: null,
    });
    return {
      action: "library",
      session: "A",
      rev,
      guest: "p",
      person,
      expected: person,
    };
  });
  const { spawn } = await import("node:child_process");
  await Promise.all(
    clients.map(
      ({ client }, i) =>
        new Promise((ok, no) => {
          const p = spawn(
            process.execPath,
            ["src-tauri/resources/media-tools/thumbnail.mjs", client],
            { windowsHide: true },
          );
          const original =
            "data:image/png;base64," +
            fs.readFileSync(
              "public/thumbnail/" + ["product", "huddle"][i] + ".png",
              "base64",
            );
          p.stdout.resume();
          let error = "";
          p.stderr.on("data", (b) => (error += b));
          p.on("close", (code) => (code ? no(Error(error)) : ok()));
          p.stdin.end(JSON.stringify({ ...requests[i], original }));
        }),
    ),
  );
  const assets = () =>
    first.call("library", { ...requests[0], list: true }).people[0].assets;
  assert.equal(assets().length, 2);
  fs.renameSync(root, root + "-offline");
  assert.throws(assets);
  fs.renameSync(root + "-offline", root);
  assert.equal(assets().length, 2);
  first.call("library", {
    ...requests[0],
    confirm: true,
    person: crypto.randomUUID(),
  });
  assert.throws(() => first.call("library", requests[0]), /link changed/);
});
test("legacy template preserves ambiguous tokens and chapter labels", async () => {
  const { importTemplate } =
    await import("../../src-tauri/resources/media-tools/copy.mjs");
  const identity = { people: [{ id: "one", name: "Jo" }], companies: [] };
  const raw = "{name} and {Name} at {Show}.\n\n01:02:03 Opening";
  const result = importTemplate(raw, identity);
  assert.equal(result.chapters[0].time, 3723);
  assert.equal(
    resolveCopy({ ...result, identity, event: "G2E", title: "Title", sub: "" })
      .info,
    "#TITLE\nTitle\n\n#DESCRIPTION\nJo and Jo at G2E.\n\n62:03 Opening\n",
  );
  assert.equal(
    importTemplate(raw, {
      ...identity,
      people: [...identity.people, { id: "two", name: "Jo" }],
    }).ambiguous,
    true,
  );
});
test("visual-only and same-name recuts preserve edits and separate timing review", () => {
  const { call, commit } = fixture().create();
  call("approve", call("approvalStatus"));
  const first = call("open").d;
  const edited = call("save", {
    rev: first.rev,
    d: {
      ...first,
      sub: "Custom subtitle",
      chapters: [
        { time: 1, label: "Editorial wording", passage: "Opening remarks" },
      ],
    },
  }).d;
  commit(2, 440, "red");
  call("approve", call("approvalStatus"));
  const visual = call("open").d;
  assert.notEqual(visual.source, edited.source);
  assert.equal(visual.audio, edited.audio);
  assert.equal(visual.review, false);
  assert.equal(visual.sub, "Custom subtitle");
  commit(2, 880, "navy");
  assert.throws(() => call("open"), /Approve the latest/);
  call("approve", call("approvalStatus"));
  const recut = call("open").d;
  assert.notEqual(recut.id, visual.id);
  assert.ok(recut.review && recut.chapters[0].unresolved);
  assert.equal(recut.chapters[0].label, "Editorial wording");
  assert.equal(call("open", { compare: true }).before, null);
});
