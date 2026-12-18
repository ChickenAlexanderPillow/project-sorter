import assert from "node:assert/strict";
import test from "node:test";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { prepareUpdate } from "../src/components/prepareUpdate.ts";

test("Windows requires a fresh verified resource after a failed installer launch", async t => {
  const release = { rid: 41, version: "1.1.0", currentVersion: "1.0.0", close: async () => {} };
  const navigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { userAgent: "Windows NT" } });
  globalThis.window = { crypto: globalThis.crypto };
  t.after(() => {
    clearMocks();
    delete globalThis.window;
    if (navigator) Object.defineProperty(globalThis, "navigator", navigator);
    else delete globalThis.navigator;
  });
  const launches: number[] = [];
  let downloads = 0;
  mockIPC((command, args) => {
    if (command === "download_pepper_update") {
      assert.equal(args.rid, 41);
      if (++downloads === 1) throw new Error("Invalid signature");
      return 100 + downloads;
    }
    assert.equal(command, "install_pepper_update");
    launches.push(args.rid);
    if (launches.length === 1) throw new Error("Installer stopped");
  });
  assert.equal(prepareUpdate(null), null);
  const update = prepareUpdate(release);
  await assert.rejects(update.download(), /Invalid signature/);
  await assert.rejects(update.install(), /No verified/);
  await update.download();
  await assert.rejects(update.install(), /Installer stopped/);
  await assert.rejects(update.install(), /No verified/);
  await update.download();
  await update.install();
  assert.deepEqual(launches, [102, 103]);
});
