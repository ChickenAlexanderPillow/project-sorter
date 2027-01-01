import { importTemplate, resolveCopy } from "./copy.mjs";
import { portraits } from "./library.mjs";
import * as fs from "node:fs";
import { join, basename, dirname, parse, resolve } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { hostname } from "node:os";
const tools = dirname(fileURLToPath(import.meta.url));
function executable(cmd) {
  const darwin = process.platform === "darwin";
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  const bundled = darwin
    ? join(tools, "../darwin-media-tools", `${cmd}-darwin-${arch}`)
    : cmd === "ffprobe"
      ? join(tools, "ffprobe.exe")
      : join(tools, "../approvals/ffmpeg.exe");
  return fs.existsSync(bundled) ? bundled : cmd;
}
const hash = (b) => createHash("sha256").update(b).digest("hex");
function check(ok, message = "Invalid thumbnail data") {
  if (!ok) throw Error(message);
}
function digest(file) {
  const h = createHash("sha256"),
    buf = Buffer.alloc(1024 * 1024),
    fd = fs.openSync(file, "r");
  try {
    let n;
    while ((n = fs.readSync(fd, buf))) h.update(buf.subarray(0, n));
    return h.digest("hex");
  } finally {
    fs.closeSync(fd);
  }
}
function read(path, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  } catch (e) {
    if (e.code === "ENOENT" && fallback !== undefined) return fallback;
    throw e;
  }
}
function put(file, value) {
  const bytes = Buffer.isBuffer(value)
    ? value
    : Buffer.from(JSON.stringify(value));
  fs.mkdirSync(dirname(file), { recursive: true });
  const tmp = file + "." + randomUUID();
  fs.writeFileSync(tmp, bytes, { flag: "wx", flush: true });
  check(digest(tmp) === hash(bytes), "Write verification failed");
  fs.renameSync(tmp, file);
}
function locked(dir, fn) {
  fs.mkdirSync(dir, { recursive: true });
  const lock = join(dir, "writer.lock");
  let fd;
  for (let i = 0; ; i++) {
    try {
      fd = fs.openSync(lock, "wx");
      fs.writeFileSync(
        fd,
        JSON.stringify({ host: hostname(), pid: process.pid }),
      );
      break;
    } catch (e) {
      if (e.code !== "EEXIST" || i >= 40) throw e;
      // Only reclaim a same-host writer after proving its process has exited.
      if (i === 5) {
        const stale = read(lock, null);
        if (
          stale?.host === hostname() &&
          Number.isSafeInteger(stale.pid) &&
          stale.pid > 0
        ) {
          try {
            process.kill(stale.pid, 0);
          } catch (err) {
            if (err.code === "ESRCH" && read(lock, null)?.pid === stale.pid)
              fs.renameSync(lock, lock + ".abandoned-" + randomUUID());
          }
        }
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try {
    return fn();
  } finally {
    fs.closeSync(fd);
    fs.unlinkSync(lock);
  }
}
function safe(name) {
  check(
    typeof name === "string" &&
      /^[^<>:"/\\|?*\x00-\x1f]+$/.test(name) &&
      !/[. ]$/.test(name),
  );
  return name;
}
function guard(root, path) {
  check(path.startsWith(root + requireSep()));
  for (let p = path; p !== root; p = dirname(p)) {
    try {
      check(!fs.lstatSync(p).isSymbolicLink(), "Linked path refused");
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  }
  return path;
}
function requireSep() {
  return process.platform === "win32" ? "\\" : "/";
}
function showFor(project) {
  const name = project
    .replace(/^\d+_/, "")
    .replace(/_?\d{4}$/, "")
    .replace(/[_-]+/g, " ")
    .trim();
  const matches = [
    [/\bICE\b/i, "ICE Barcelona"],
    [/Lisbon/i, "SBC Summit"],
    [/G2E/i, "G2E"],
    [/sigma.*malta/i, "SiGMA Malta"],
    [/sigma.*euro/i, "SiGMA Euro-Med"],
    [/sigma.*central/i, "SiGMA Central Europe"],
  ].filter(([pattern]) => pattern.test(name));
  return matches.length > 1 ? "" : (matches[0]?.[1] ?? name);
}
function fingerprint(path) {
  const s = fs.statSync(path, { bigint: true });
  return {
    size: Number(s.size),
    modified: {
      secs_since_epoch: Number(s.mtimeNs / 1000000000n),
      nanos_since_epoch: Number(s.mtimeNs % 1000000000n),
    },
  };
}
const run = (cmd, args, binary = false, timeout) =>
  execFileSync(executable(cmd), args, {
    windowsHide: true,
    timeout,
    maxBuffer: 64000000,
    encoding: binary ? null : "utf8",
  });
function audio(file, id, folder) {
  const wav = join(folder, id + ".wav"),
    record = wav + ".json",
    prior = read(record, null);
  if (prior?.source === id && fs.existsSync(wav) && digest(wav) === prior.audio)
    return prior;
  fs.mkdirSync(folder, { recursive: true });
  const temp = wav + randomUUID() + ".wav";
  run("ffmpeg", [
    "-v",
    "error",
    "-nostdin",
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
    temp,
  ]);
  check(
    digest(file) === id && fs.statSync(temp).size > 80,
    "Source changed or audio missing",
  );
  const duration = Number(
    run("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "csv=p=0",
      file,
    ]),
  );
  check(duration > 0);
  const result = { source: id, audio: digest(temp), duration };
  fs.renameSync(temp, wav);
  put(record, result);
  return result;
}
export function worker(client, q) {
  client = resolve(client);
  const root = dirname(dirname(client)),
    project = basename(dirname(client)),
    name = basename(client);
  const path = (...parts) => guard(root, resolve(root, ...parts));
  check(!fs.lstatSync(root).isSymbolicLink());
  path(client);
  const config = read(path(".pepper/native-thumbnail.json"));
  check(
    config.fixture === true &&
      config.id &&
      Number.isFinite(Date.parse(config.since)),
    "Isolated fixture workspace required",
  );
  const type = name.split("_").pop().toUpperCase();
  check(["HUDDLE", "PRODUCT", "EXHIBITOR"].includes(type));
  const meta = read(path(client, ".pepper-client.json"), {});
  const key = hash(JSON.stringify([config.id, project, meta.id || name]));
  check(!config.excluded?.includes(project + "/" + name), "Client excluded");
  const dir = path(".pepper/thumbnail-projects/v1/native", key);
  const store = (...args) => path(dir, ...args);
  const head = store("head.json"),
    owner = store("editor.json"),
    final = path(client, "04_FINAL");
  const tx = path(client, ".pepper-thumbnail-attempt.json");
  function recover() {
    const a = read(tx, null);
    if (!a) return;
    const archive = path(final, "_ARCHIVE", safe(a.id));
    for (const [n, h] of Object.entries(a.next)) {
      const target = path(final, safe(n));
      if (
        fs.existsSync(target) &&
        (!Object.hasOwn(a.old, n) || fs.existsSync(path(archive, n)))
      ) {
        check(digest(target) === h, "Changed FINAL needs review");
        fs.renameSync(target, store(a.id, n));
      }
    }
    for (const [n, h] of Object.entries(a.old)) {
      const from = path(archive, safe(n)),
        to = path(final, n);
      if (fs.existsSync(from)) {
        check(!fs.existsSync(to) && digest(from) === h);
        fs.renameSync(from, to);
      }
      check(digest(to) === h);
    }
    fs.unlinkSync(tx);
  }
  function deliver(d) {
    const record = ".pepper-final.json",
      oldRecord = read(path(final, record), null);
    const id = randomUUID(),
      stage = store(id),
      archive = path(final, "_ARCHIVE", id);
    const old = {},
      next = {};
    check(
      !oldRecord?.final_filename ||
        oldRecord.final_filename.startsWith(name + "_FINAL."),
      "Unexpected FINAL record",
    );
    check(
      (oldRecord?.packageFiles ?? []).every(
        (n) =>
          n === "INFO.txt" ||
          /^[A-Z0-9_.-]+_THUMBNAIL(?:_VERTICAL)?\.jpg$/.test(n),
      ),
      "Unexpected package file",
    );
    for (const n of [
      ...(oldRecord?.packageFiles ?? []),
      oldRecord?.final_filename,
      record,
    ].filter(Boolean)) {
      const f = path(final, safe(n));
      if (fs.existsSync(f)) old[n] = digest(f);
    }
    if (d) {
      const { info, stem } = resolveCopy(d);
      check(
        Boolean(q.vertical) === Boolean(d.vertical),
        "Preview orientation changed",
      );
      check(
        d.identity.people.length <= 4 &&
          d.identity.people.every(
            (p) =>
              p.name.trim() &&
              d.identity.companies.some((c) => c.id === p.company_id),
          ),
        "Check guest details",
      );
      for (const pin of Object.values(d.photos)) {
        if (!pin.sha) continue;
        check(
          digest(store("assets", safe(pin.sha) + ".webp")) === pin.sha &&
            hash(Buffer.from(pin.headshotUrl.split(",")[1], "base64")) ===
              pin.sha,
          "Pinned portrait changed",
        );
      }
      check(
        d.title.trim() &&
          d.event &&
          d.identity.companies.length &&
          d.identity.companies.every((c) => c.name.trim()) &&
          info.trim() &&
          !/[{}]/.test(info) &&
          !d.review,
        "Check identity, copy and chapter timings",
      );
      check(
        d.chapters.every((c) => !c.unresolved) &&
          d.chapters.every(
            (c, i) =>
              Number.isFinite(c.time) &&
              c.time >= 0 &&
              c.time < d.duration &&
              (!i || c.time > d.chapters[i - 1].time) &&
              c.label.trim(),
          ),
        "Invalid chapters",
      );
      const video = name + "_FINAL" + parse(d.filename).ext;
      fs.mkdirSync(stage);
      for (const [suffix, data] of [
        ["", q.jpeg],
        ["_VERTICAL", q.vertical],
      ]) {
        if (suffix && !data) continue;
        const n = stem + "_THUMBNAIL" + suffix + ".jpg",
          bytes = Buffer.from(data.split(",")[1], "base64");
        check(bytes[0] === 255 && bytes[1] === 216);
        put(join(stage, n), bytes);
        check(
          run("ffprobe", [
            "-v",
            "error",
            "-show_entries",
            "stream=width,height",
            "-of",
            "csv=p=0",
            join(stage, n),
          ]).trim() === (suffix ? "1080,1920" : "1920,1080"),
          "Invalid artwork",
        );
        next[n] = hash(bytes);
      }
      put(join(stage, "INFO.txt"), Buffer.from(info));
      next["INFO.txt"] = hash(info);
      const source = latest();
      check(source.id === d.id, "New approval available");
      fs.copyFileSync(source.file, join(stage, video));
      check(
        digest(join(stage, video)) === d.source &&
          digest(source.file) === d.source &&
          latest().id === d.id,
        "Clean export changed",
      );
      put(join(stage, record), {
        source_filename: d.filename,
        version: d.version,
        final_filename: video,
        source: fingerprint(source.file),
        published: fingerprint(join(stage, video)),
        published_at: new Date().toISOString(),
        migrated: false,
        packageFiles: Object.keys(next),
        revision: d.rev,
        draft: d.id,
      });
      next[video] = d.source;
      next[record] = digest(join(stage, record));
      for (const n of Object.keys(next)) {
        const f = path(final, n);
        if (fs.existsSync(f)) old[n] = digest(f);
      }
    } else check(oldRecord?.draft, "No native package");
    fs.mkdirSync(archive, { recursive: true });
    put(tx, { id, old, next });
    try {
      for (const [n, h] of Object.entries(old)) {
        check(digest(path(final, n)) === h);
        fs.renameSync(path(final, n), join(archive, n));
      }
      let i = 0;
      for (const [n, h] of Object.entries(next)) {
        check(!fs.existsSync(path(final, n)));
        fs.renameSync(join(stage, n), path(final, n));
        if (++i === q.failAt) throw Error("Simulated interruption");
        check(digest(path(final, n)) === h);
      }
      if (d) check(latest().id === d.id, "New approval during delivery");
      fs.renameSync(tx, store(id + ".committed.json"));
    } catch (e) {
      recover();
      throw e;
    }
    return { delivered: true };
  }
  const exports = path(client, "03_EXPORTS");
  function latest() {
    const state = read(path(exports, "_state/approval-watcher.json"));
    const rows = Object.values(state.processed)
      .filter(
        (r) =>
          r.pending_source &&
          Date.parse(r.processed_at) >= Date.parse(config.since),
      )
      .map((r) => {
        const filename = safe(basename(r.pending_source)),
          file = path(exports, "APPROVAL/PENDING", filename);
        if (!fs.existsSync(file)) return;
        const manifest = read(
          path(exports, "APPROVAL/JSON", safe(basename(r.manifest))),
        );
        check(
          manifest.output_sha256 === r.output_sha256 &&
            basename(manifest.source_path) === filename &&
            /^[a-f0-9]{64}$/.test(manifest.source_sha256),
          "Approval mismatch",
        );
        const m = parse(filename).name.match(/^(.*?)[_ -]v(\d+)$/i);
        const asset = m?.[1] ?? parse(filename).name,
          version = Number(m?.[2] ?? 1),
          source = manifest.source_sha256;
        return {
          filename,
          file,
          asset,
          version,
          source,
          approvalHash: manifest.output_sha256,
          id: hash(JSON.stringify([key, asset, version, source])),
        };
      })
      .filter(Boolean)
      .sort((a, b) => b.version - a.version);
    check(
      rows.length &&
        rows.every(
          (r, i) =>
            !i || (r.asset === rows[0].asset && r.version < rows[0].version),
        ),
      "Waiting for one committed main export",
    );
    return rows[0];
  }
  function commit(d, savedMs) {
    const rev = randomUUID(),
      value = { ...d, rev, parent: d.rev ?? null };
    put(store("revisions", rev + ".json"), value);
    put(head, { rev, savedMs });
    return value;
  }
  return locked(dir, () => {
    recover();
    if (q.action === "unpublish") return deliver(null);
    const pointer = read(head, null);
    let d = pointer && read(store("revisions", safe(pointer.rev) + ".json"));
    const source = latest(),
      { file, approvalHash, ...snapshot } = source;
    const approval = store("approved.json");
    const token = hash(JSON.stringify([source.id, approvalHash]));
    const decision = read(approval, null);
    const approved = decision?.token === token;
    if (q.action === "approvalStatus") return { approved, approvedAt: approved ? decision.at : null, token, version: source.version };
    if (q.action === "approve") {
      check(q.token === token && q.version === source.version, "Approval changed. Reopen the latest version.");
      put(approval, { token, version: source.version, at: new Date().toISOString() });
      return { approved: true };
    }
    if (q.action === "prepare" && !approved) return { skipped: true };
    if (!approved && q.action !== "release")
      throw Error("Approve the latest version before opening Delivery.");
    if (
      d?.id === source.id &&
      JSON.stringify(d.fingerprint) !== JSON.stringify(fingerprint(file))
    ) {
      check(digest(file) === source.source, "Clean export changed");
    }
    const lock = read(owner, {}),
      now = Date.now();
    check(q.session || q.action === "prepare");
    const mine =
      lock.session === q.session || !lock.session || now - lock.time > 90000;
    if (q.action === "open" || q.action === "prepare") {
      if (d?.id !== source.id) {
        check(
          !d || (d.asset === source.asset && d.version <= source.version),
          "Approval identity changed",
        );
        check(
          !meta.identity ||
            (meta.identity.people.length <= 4 &&
              meta.identity.people.every((p) =>
                meta.identity.companies.some((c) => c.id === p.company_id),
              )),
          "Check guest companies",
        );
        check(digest(file) === source.source, "Clean export hash mismatch");
        const provenance = audio(file, source.source, path(exports, "AUDIO"));
        const mock = read(
          store("responses", provenance.audio + ".json"),
          read(path(".pepper", "fixtures", provenance.audio + ".json"), {}),
        );
        const same =
          d?.audio === provenance.audio && d.duration === provenance.duration;
        const identity = meta.identity ?? { companies: [], people: [] };
        const body = identity.people.flatMap((p) => [
          { field: "Name", id: p.id },
          ...(p.title ? [", ", { field: "Title", id: p.id }] : []),
          " at ",
          { field: "Company", id: p.company_id, guest: p.id },
          ". ",
        ]);
        const imported =
          typeof mock.body === "string"
            ? importTemplate(mock.body, identity)
            : null;
        d = commit({
          identity,
          type,
          event: showFor(project),
          sponsored: !!(meta.sponsored || meta.paid),
          title: mock.title ?? "",
          sub: mock.sub ?? "",
          body: imported?.body ?? mock.body ?? body,
          legacy: imported?.legacy,
          chapters: mock.chapters ?? imported?.chapters ?? [],
          photos: {},
          ...d,
          ...(d && !same
            ? {
                transcriptText: "",
                headlineSet: null,
                prior: { filename: d.filename, source: d.source },
                chapters: d.chapters.map((c) => ({
                  ...c,
                  unresolved: true,
                  priorTime: c.time,
                })),
              }
            : {}),
          ...snapshot,
          ...provenance,
          fingerprint: fingerprint(file),
          segments: same ? d.segments : (mock.segments ?? []),
          review: (!!d && (!same || d.review)) || !!imported?.ambiguous,
          upstream: d?.upstream ?? identity,
        }, pointer?.savedMs);
      }
      if (q.action === "prepare") return {};
      if (mine) put(owner, { ...lock, session: q.session, time: Date.now() });
      let before = null;
      if (q.compare && d.review && d.prior) {
        for (const sub of ["", "_SUPERSEDED"]) {
          const candidate = path(
            exports,
            "APPROVAL/PENDING",
            sub,
            safe(d.prior.filename),
          );
          if (
            fs.existsSync(candidate) &&
            digest(candidate) === d.prior.source
          ) {
            before = candidate;
            break;
          }
        }
      }
      return {
        d,
        before,
        file,
        mine,
        request: lock.request,
        key,
        identity: meta.identity,
      };
    }
    if (q.action === "frames") {
      check(d?.id === source.id && d.type === "PRODUCT", "Product video changed");
      const cache = store("frames", source.source + ".json");
      const saved = read(cache, null);
      if (saved?.version === 2) return { frames: saved.frames };
      const start = Math.min(10.5, d.duration / 5), end = d.duration - start;
      const count = Math.min(12, Math.max(3, Math.floor((end - start) / 10) + 1));
      const frames = [];
      for (let i = 0; i < count; i++) {
        const timestamp = start + (end - start) * i / (count - 1);
        try {
          const image = run("ffmpeg", [
            "-v", "error", "-nostdin", "-ss", timestamp.toFixed(3),
            "-i", file, "-frames:v", "1", "-vf", "scale='min(1280,iw)':-2",
            "-q:v", "3", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1",
          ], true, 20000);
          if (image.length) frames.push({
            timestamp,
            image: "data:image/jpeg;base64," + image.toString("base64"),
          });
        } catch { /* A single failed seek should not discard the other frames. */ }
      }
      check(frames.length, "Could not extract product frames");
      if (frames.length === count) put(cache, { version: 2, frames });
      return { frames };
    }
    if (q.action === "request") {
      put(owner, { ...lock, request: q.session });
      return {};
    }
    check(
      lock.session === q.session &&
        mine &&
        d?.rev === q.rev &&
        source.id === d.id,
      "Stale draft or editing control changed",
    );
    if (q.action === "release") {
      put(owner, lock.request ? { session: lock.request, time: now } : {});
      return {};
    }
    put(owner, { ...lock, time: now });
    if (q.action === "publish") return deliver(d);
    if (q.action === "library")
      return portraits({
        path,
        store,
        key,
        d,
        q,
        put,
        read,
        locked,
        hash,
        check,
        safe,
        run,
        digest,
      });
    check(q.action === "save");
    check(q.d.id === d.id, "Wrong draft");
    const patch = Object.fromEntries(
      [
        "identity",
        "upstream",
        "event",
        "title",
        "sub",
        "manualSubtitle",
        "body",
        "highlights",
        "chapters",
        "review",
        "photos",
        "vertical",
        "segments",
        "transcriptText",
        "headlineSet",
        "videoTitle",
        "generatedFields",
        "chapterSource",
        "product",
        "background",
      ]
        .filter((k) => k in q.d)
        .map((k) => [k, q.d[k]]),
    );
    const savedMs = Date.now();
    return { d: commit({ ...d, ...patch }, savedMs), savedMs };
  });
}
if (
  process.argv[1] &&
  fs.existsSync(process.argv[1]) &&
  fs.realpathSync.native(process.argv[1]) === fs.realpathSync.native(fileURLToPath(import.meta.url))
) {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;
  try {
    process.stdout.write(
      JSON.stringify(worker(process.argv[2], JSON.parse(raw))),
    );
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
