// Wait for the transaction to commit before attempting the shared write.
async function access(mode, operation) {
  const db = await new Promise((ok, no) => {
    const request = indexedDB.open("pepper-headshots", 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore("pending", { keyPath: "key" });
    request.onsuccess = () => ok(request.result);
    request.onerror = () => no(request.error);
  });
  try {
    return await new Promise((ok, no) => {
      const tx = db.transaction("pending", mode);
      const request = operation(tx.objectStore("pending"));
      tx.oncomplete = () => ok(request.result);
      tx.onabort = () => no(tx.error);
    });
  } finally {
    db.close();
  }
}
export const pendingFor = (client) =>
  access("readonly", (store) => store.getAll()).then((items) =>
    items.filter((item) => item.client === client),
  );
export const synced = (key) =>
  access("readwrite", (store) => store.delete(key));
export async function queue(client, source, payload) {
  const data = await (await fetch(payload.original)).arrayBuffer();
  const hash = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", data)),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
  const key = JSON.stringify([
    client,
    source,
    payload.guest,
    payload.person,
    hash,
  ]);
  await access("readwrite", (store) =>
    store.put({ ...payload, client, source, key, hash }),
  );
  return key;
}
