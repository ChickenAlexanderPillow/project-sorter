import { Channel, invoke, Resource } from "@tauri-apps/api/core";
import type { DownloadEvent, Update } from "@tauri-apps/plugin-updater";
import type { PepperUpdate } from "./updateProgress";

// Keep the standard Tauri release check and signature verification. The Windows
// handoff waits for NSIS to confirm startup before requesting a normal app exit.
export function prepareUpdate(update: Update | null): PepperUpdate | null {
  if (!update || !navigator.userAgent.includes("Windows")) return update;
  let verified: Resource | undefined;
  return {
    currentVersion: update.currentVersion,
    version: update.version,
    async download(onEvent) {
      await verified?.close();
      verified = undefined;
      const rid = await invoke<number>("download_pepper_update", {
        rid: update.rid, progress: new Channel<DownloadEvent>(onEvent),
      });
      verified = new Resource(rid);
    },
    async install() {
      if (!verified) throw new Error("No verified Pepper update");
      const { rid } = verified;
      verified = undefined; // The native command consumes the resource, even on launch failure.
      await invoke("install_pepper_update", { rid });
    },
    async close() {
      await Promise.all([verified?.close(), update.close()]);
    },
  };
}
