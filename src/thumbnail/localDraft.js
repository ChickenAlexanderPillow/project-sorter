import { previewPreparation } from "../components/previewPreparation";
import { joinFsPath } from "../components/fsPath";
// Dev-only drafts live in this WebView. Never send a real client path to the fixture writer.
function transaction(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("pepper-thumbnail-dev", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("records");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("records", mode);
      let result;
      tx.oncomplete = () => {
        db.close();
        resolve(result);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error || Error("Draft changed. Reopen the client."));
      };
      fn(tx.objectStore("records"), (value) => {
        result = value;
      });
    };
  });
}
function read(key) {
  return transaction("readonly", (store, ok) => {
    const get = store.get(key);
    get.onsuccess = () => ok(get.result);
  });
}
function update(key, apply) {
  return transaction("readwrite", (store, ok) => {
    const get = store.get(key);
    get.onsuccess = () => {
      try {
        const record = apply(get.result);
        store.put(record, key);
        ok(record);
      } catch {
        store.transaction.abort();
      }
    };
  });
}
function eventName(folder) {
  const label = folder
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
  ].filter(([pattern]) => pattern.test(label));
  return matches.length > 1 ? "" : (matches[0]?.[1] ?? label);
}
// Older local drafts seeded these suggestions from the client folder.
export function manualCopy(draft) {
  if (draft.manualSubtitle) {
    // Keep deliberate legacy overrides, but derive blank credits from the client.
    return draft.type !== "HUDDLE" && !draft.sub?.trim()
      ? { ...draft, manualSubtitle: false }
      : draft;
  }
  if (draft.manualSubtitle === false) return draft;
  const original = draft.upstream ?? draft.identity;
  const company = original.companies.map((c) => c.name).join(" & ");
  const names = original.people
    .map((p) => p.name)
    .filter(Boolean)
    .join(" & ");
  const seeded = draft.ideas?.length > 0;
  return {
    ...draft,
    manualSubtitle: false,
    ideas: [],
    title: seeded && draft.title === draft.ideas[0] ? "" : draft.title,
    sub:
      seeded &&
      draft.type === "HUDDLE" &&
      draft.sub === (names ? company : draft.event)
        ? ""
        : draft.sub,
  };
}

export function localDraft({
  clientPath,
  projectRoot,
  type,
  identity,
  sponsored,
  clean,
}) {
  const client = clientPath.replaceAll("\\", "/").toLowerCase();
  const source = JSON.stringify([
    client,
    clean?.relative_path,
    clean?.size,
    clean?.added_at,
  ]);
  const key = "draft:" + source;
  const folder = projectRoot.split(/[\\/]/).filter(Boolean).at(-1) || "";
  const event = eventName(folder);
  const file = clean
    ? joinFsPath(clientPath, "03_EXPORTS", clean.relative_path)
    : "";
  const initial = {
    id: source,
    source,
    rev: "initial",
    type,
    identity,
    upstream: identity,
    sponsored,
    event,
    filename: clean?.filename,
    version: clean?.version,
    manualSubtitle: false,
    title: "",
    sub: "",
    body: identity.people.flatMap((p) => [
      { field: "Name", id: p.id },
      ...(p.title ? [", ", { field: "Title", id: p.id }] : []),
      " at ",
      { field: "Company", id: p.company_id, guest: p.id },
      ". ",
    ]),
    photos: {},
    chapters: [],
    segments: [],
  };
  return async (request) => {
    const q = request;
    if (q.action === "open") {
      let draft = await read(key);
      if (!draft && clean) {
        // Carry editorial work across cuts, never audio or timestamps.
        const prefix = "draft:" + JSON.stringify([client]).slice(0, -1) + ",";
        const previous = await transaction("readonly", (store, ok) => {
          const range = IDBKeyRange.bound(prefix, prefix + "\uffff");
          const cursor = store.openCursor(range);
          let latest;
          cursor.onsuccess = () => {
            const row = cursor.result;
            if (!row) return ok(latest);
            const value = row.value;
            if (value.type === type && (value.version ?? 0) <= clean.version &&
                (!latest || (value.version ?? 0) >= (latest.version ?? 0))) latest = value;
            row.continue();
          };
        });
        if (previous) {
          const { title, sub, product, videoTitle, body, highlights, generatedFields, identity, upstream, manualSubtitle } = manualCopy(previous);
          draft = { ...initial, title, sub, product, videoTitle, body, highlights, generatedFields, identity, upstream, manualSubtitle };
        }
      }
      draft = manualCopy(draft ?? initial);
      const available =
        file &&
        (await previewPreparation.prepare(file).then(
          () => true,
          () => false,
        ));
      return { d: draft, mine: true, file: available ? file : "", identity };
    }
    if (q.action === "save") {
      const d = await update(key, (prior) => {
        if ((prior?.rev ?? "initial") !== q.rev) throw Error();
        return { ...q.d, rev: crypto.randomUUID() };
      });
      return { d };
    }
    if (q.action === "library") {
      const libraryKey =
        "portraits:" +
        projectRoot.split(/[\\/]/).slice(0, -1).join("/").toLowerCase();
      const link = JSON.stringify([client, q.guest]);
      const list = ({ links = {}, people = [] } = {}) => ({
        current: links[link] ? { id: links[link] } : null,
        people,
      });
      if (q.list) return list(await read(libraryKey));
      let draft = await read(key);
      if (!draft && clean) {
        // Carry editorial work across cuts, never audio or timestamps.
        const prefix = "draft:" + JSON.stringify([client]).slice(0, -1) + ",";
        const previous = await transaction("readonly", (store, ok) => {
          const range = IDBKeyRange.bound(prefix, prefix + "\uffff");
          const cursor = store.openCursor(range);
          let latest;
          cursor.onsuccess = () => {
            const row = cursor.result;
            if (!row) return ok(latest);
            const value = row.value;
            if (value.type === type && (value.version ?? 0) <= clean.version &&
                (!latest || (value.version ?? 0) >= (latest.version ?? 0))) latest = value;
            row.continue();
          };
        });
        if (previous) {
          const { title, sub, product, videoTitle, body, highlights, generatedFields, identity, upstream, manualSubtitle } = manualCopy(previous);
          draft = { ...initial, title, sub, product, videoTitle, body, highlights, generatedFields, identity, upstream, manualSubtitle };
        }
      }
      draft = manualCopy(draft ?? initial);
      const guest = draft.identity.people.find((g) => g.id === q.guest);
      if (!guest) throw Error("Save guest details first.");
      const company = draft.identity.companies.find(
        (c) => c.id === guest.company_id,
      )?.name;
      if (q.original) {
        const img = new Image();
        img.src = q.original;
        await img.decode();
        if (!img.width || img.width * img.height > 40000000)
          throw Error("Choose a smaller portrait.");
      }
      const record = await update(
        libraryKey,
        ({ links = {}, people = [] } = {}) => {
          if ((links[link] ?? null) !== q.expected && links[link] !== q.person)
            throw Error();
          let person = people.find((p) => p.id === q.person);
          if (!person) {
            person = { id: q.person, names: [], companies: [], assets: [] };
            people.push(person);
          }
          if (!person.names.includes(guest.name)) person.names.push(guest.name);
          if (company && !person.companies.includes(company))
            person.companies.push(company);
          links[link] = q.person;
          if (
            q.original &&
            !person.assets.some((a) => a.preview === q.original)
          )
            person.assets.unshift({
              id: crypto.randomUUID(),
              preview: q.original,
              created: new Date().toISOString(),
              frame: q.frame,
              source,
            });
          return { links, people };
        },
      );
      const asset = record.people
        .find((p) => p.id === q.person)
        .assets.find((a) =>
          q.original ? a.preview === q.original : a.id === q.asset,
        );
      return asset
        ? {
            pin: {
              person: q.person,
              headshotUrl: asset.preview,
              frame: asset.frame,
              source: asset.source,
              id: asset.id,
            },
          }
        : list(record);
    }
    throw Error("Local preview only");
  };
}
