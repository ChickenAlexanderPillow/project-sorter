import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { projectTimes } from "./activity";
import type { ClientInfo } from "../App";

// Vite can hot-reload against a dev binary from before edit_ms was added.
// Only use the older, read-only listing command for those scans.
export function useEditTimes(rows: ClientInfo[]) {
  const [times, setTimes] = useState<Map<string, ReturnType<typeof projectTimes>>>(() => new Map());
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const pending = rows.filter(row => row.status !== "Not a client" && !row.exportStatusLoading
      && row.cacheOrder == null && row.export_status.edit_ms === undefined);
    if (!pending.length) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const result = new Map<string, ReturnType<typeof projectTimes>>();
      for (const row of pending) {
        if (cancelled) return;
        try {
          const listing = await invoke<{files: Parameters<typeof projectTimes>[0]}>("client_files_list",
            {clientPath: row.path, category: "edit"});
          result.set(row.path, projectTimes(listing.files));
        } catch { /* Missing or unavailable edit folder. */ }
      }
      if (!cancelled) setTimes(result);
    }, 400);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [rows]);
  return times;
}
