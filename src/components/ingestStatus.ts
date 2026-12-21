import { invoke } from "@tauri-apps/api/core";
import type { IngestProgressSnapshot } from "./ingestProgress";
import type { CopySession } from "./ingestSources";

export type Lease = { locked:boolean; writing?:boolean; owner:string|null; stale:boolean; own?:boolean; collecting?:boolean; stopping?:boolean };
export type Progress = IngestProgressSnapshot & { updated_at:string; project_root:string };

function readStatus(projectRoot: string) {
  return [
    invoke<Progress|null>("ingest_progress", {projectRoot}),
    invoke<Lease>("ingest_lease_status", {projectRoot}),
    invoke<CopySession|null>("ingest_copy_session", {projectRoot}),
  ] as const;
}

type Reads = ReturnType<typeof readStatus>;
type Listener = (reads: Reads) => void;

// The workspace always requests fresh data. The overview can follow those
// same requests while it is watching this project, including background jobs.
export function createIngestStatus(read = readStatus) {
  const listeners = new Map<string, Listener>();
  return {
    workspace(projectRoot: string) {
      const reads = read(projectRoot);
      listeners.get(projectRoot)?.(reads);
      return reads;
    },
    watch(projectRoot: string, update: (progress: Progress|null, lease: Lease, session: CopySession|null) => void) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let generation = 0;
      function follow([progress, lease, session]: Reads) {
        clearTimeout(timer);
        const current = ++generation;
        Promise.all([progress, lease, session.catch(() => null)]).then(
          values => { if (current === generation) update(...values); },
          () => { /* Keep the last activity until its lease expires. */ },
        ).finally(() => {
          if (current === generation) timer = setTimeout(() => follow(read(projectRoot)), 1500);
        });
      }
      listeners.set(projectRoot, follow);
      follow(read(projectRoot));
      return () => {
        ++generation;
        clearTimeout(timer);
        listeners.delete(projectRoot);
      };
    },
  };
}

export const ingestStatus = createIngestStatus();
