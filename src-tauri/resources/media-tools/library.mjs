import * as fs from "node:fs";
import { randomUUID } from "node:crypto";

export function portraits({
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
}) {
  const guest = d.identity.people.find((p) => p.id === q.guest);
  check(guest);
  const root = path(".pepper/headshots/v1"),
    link = path(root, "links", key, hash(guest.id) + ".json");
  const people = path(root, "people");
  const current = read(link, null);
  const list = () =>
    fs.existsSync(people)
      ? fs.readdirSync(people).flatMap((id) => {
          const record = read(path(people, safe(id), "person.json"), null);
          if (!record) return [];
          return {
            ...record,
            assets: record.assets.map((asset) => {
              const preview = path(
                people,
                id,
                "assets",
                safe(asset.id),
                "versions",
                safe(asset.version),
                "preview.webp",
              );
              return {
                ...asset,
                preview: fs.existsSync(preview)
                  ? "data:image/webp;base64," +
                    fs.readFileSync(preview).toString("base64")
                  : null,
              };
            }),
          };
        })
      : [];
  if (q.list) return { current, people: list() };
  check(
    (current?.id ?? null) === q.expected ||
      (q.original && current?.id === q.person && !!q.person),
    "Guest link changed. Confirm again.",
  );
  const person = q.person || current?.id || randomUUID();
  check(/^[a-f0-9-]{36}$/.test(person));
  const folder = path(people, person);
  return locked(folder, () => {
    const record = read(path(folder, "person.json"), {
      id: person,
      names: [],
      companies: [],
      assets: [],
    });
    const company = d.identity.companies.find(
      (c) => c.id === guest.company_id,
    )?.name;
    for (const [field, value] of [
      ["names", guest.name],
      ["companies", company],
    ])
      if (value && !record[field].includes(value)) record[field].push(value);
    if (current?.id !== person) {
      check(
        q.confirm && q.expected === (current?.id ?? null),
        "Confirm guest link",
      );
      put(path(folder, "person.json"), record);
      put(link, { id: person });
    }
    let asset = record.assets.find((a) => a.id === q.asset);
    if (q.original) {
      const bytes = Buffer.from(q.original.split(",")[1], "base64"),
        id = hash(bytes);
      const src = path(folder, "assets", id, "original");
      if (!fs.existsSync(src)) put(src, bytes);
      check(digest(src) === id);
      const probe = JSON.parse(
        run("ffprobe", ["-v", "error", "-show_streams", "-of", "json", src]),
      ).streams[0];
      check(
        ["png", "mjpeg", "webp"].includes(probe.codec_name) &&
          probe.width > 0 &&
          probe.height > 0 &&
          probe.width * probe.height <= 40000000,
      );
      asset = record.assets.find((a) => a.id === id);
      if (!asset) {
        const version = "webp-v1",
          dest = path(folder, "assets", id, "versions", version, "cutout.webp");
        const result = run(
          "ffmpeg",
          [
            "-v",
            "error",
            "-nostdin",
            "-i",
            src,
            "-frames:v",
            "1",
            "-lossless",
            "1",
            "-c:v",
            "libwebp",
            "-f",
            "webp",
            "pipe:1",
          ],
          true,
        );
        check(result.length > 30);
        put(dest, result);
        const preview = run(
          "ffmpeg",
          [
            "-v",
            "error",
            "-nostdin",
            "-i",
            dest,
            "-frames:v",
            "1",
            "-vf",
            "scale=128:-1",
            "-c:v",
            "libwebp",
            "-f",
            "webp",
            "pipe:1",
          ],
          true,
        );
        put(
          path(folder, "assets", id, "versions", version, "preview.webp"),
          preview,
        );
        asset = {
          id,
          version,
          sha: hash(result),
          key,
          source: d.source,
          frame: q.frame,
          created: new Date().toISOString(),
        };
        record.assets.unshift(asset);
      }
    }
    put(path(folder, "person.json"), record);
    if (!asset) return { current: { id: person }, people: list() };
    const data = fs.readFileSync(
      path(
        folder,
        "assets",
        safe(asset.id),
        "versions",
        safe(asset.version),
        "cutout.webp",
      ),
    );
    check(hash(data) === asset.sha);
    put(store("assets", asset.sha + ".webp"), data);
    return {
      pin: {
        ...asset,
        person,
        headshotUrl: "data:image/webp;base64," + data.toString("base64"),
      },
    };
  });
}
