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

export function approvalWaitReason(
  root: string, clientPath: string,
  pool?: { mode: string | null; ready: boolean; jobs: ApprovalJob[]; workers: { availability: string }[] },
  local = false,
): string | null {
  if (!pool?.mode) return local ? null : "Pool unavailable";
  const jobs = pool.jobs.filter(j => j.client && pathKey(root + "/" + j.client) === pathKey(clientPath));
  if (jobs.some(j => j.state === "claimed")) return null;
  if (jobs.some(j => ["failed", "needs-review"].includes(j.state))) return "Needs attention";
  if (pool.mode !== "active" || !pool.ready) return "Pool inactive";
  if (!pool.workers.some(w => w.availability === "ready")) return "No worker available";
  return null;
}
