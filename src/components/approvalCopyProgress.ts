type ApprovalJob = { client?: string; state: string; progress: number };

function pathKey(path: string) {
  return path.replace(/[\\/]+/g, "/").replace(/\/$/, "").toLowerCase();
}

// Workers on different PCs can mount the same workspace under different drives.
// Each job supplies the client directory relative to the shared workspace.
export function approvalCopyProgress(
  root: string, clientPath: string, pool?: { mode: string | null; jobs: ApprovalJob[] },
): number | null {
  if (!root || !pool || (pool.mode !== "active" && pool.mode !== "draining")) return null;
  const client = pathKey(clientPath);
  const job = pool.jobs.find(j => j.state === "claimed" && j.client &&
    pathKey(root + "/" + j.client) === client);
  if (!job || !Number.isFinite(job.progress) || job.progress <= 0) return null;
  return Math.min(99, Math.floor(job.progress));
}
