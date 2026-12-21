import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

type Row = {
  availability: string;
  status: { name: string; jobId?: string; workerId: string; adobe: string; load: {
    cpu: number | null; encoder: number | null; freeMiB: number | null;
  }};
};
type Pool = {
  mode: "disabled" | "active" | "draining" | null;
  ready: boolean;
  gpu?: number | null;
  revision: string;
  workerId: string;
  workers: Row[];
  jobs: { workerId?: string; client?: string; stage?: string; name: string; id: string; state: string; progress: number }[];
  error?: string;
};

export function useApprovalPool(root: string) {
  const [pool, setPool] = useState<Pool>();
  useEffect(() => {
    let stopped = false;
    let timer: number;
    async function poll() {
      const next = await invoke<Pool>("approval_pool", { root }).catch(() => undefined);
      if (!stopped) {
        setPool(next);
        timer = window.setTimeout(poll, next ? 1000 : 5000);
      }
    }
    setPool(undefined);
    if (root) void poll();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [root]);
  return pool;
}

const percent = (n: number | null | undefined) => n == null ? "—" : Math.round(n) + "%";

export function ApprovalWorker({ pool, root }: { pool?: Pool; root: string }) {
  const [jobId, selectJob] = useState<string>();
  const [action, choose] = useState("");
  const [password, enter] = useState("");
  const [message, report] = useState("");
  useEffect(() => { if (pool?.error) report(pool.error); }, [pool?.error]);
  useEffect(() => { choose(""); enter(""); report(""); }, [root, pool?.revision]);
  const online = pool?.workers.filter(w => w.availability !== "offline") ?? [];
  const active = pool?.jobs.filter(j => ["claimed", "interrupted"].includes(j.state)) ?? [];
  const attention = pool?.jobs.filter(j => ["failed", "needs-review"].includes(j.state)) ?? [];
  const connected = online.filter(w => w.availability !== "unavailable").length;
  const button = (name: string, label: string, disabled = false) =>
    <button type="button" className="ghost" disabled={disabled || !!action} onClick={() => { selectJob(undefined); choose(name); report(""); }}>{label}</button>;
  return <section className="settings-group">
    <h4>Render pool</h4>
    <div className="settings-row">
      <div><strong>{!pool?.mode ? "Unavailable" : pool.mode === "disabled" ? "Disabled" : !pool.ready ? "Handover missing" : pool.mode === "active" ? "Active" : "Draining"}</strong>
        <small>{!pool?.mode ? "Waiting for the workspace and worker." :
          pool.mode === "disabled" ? pool.ready ? "Handover confirmed. Both PCs must be ready." : "Pepper is off. Waiting for the Docker watcher handover." :
          !pool.ready ? "Processing stopped. Check the handover before resuming." :
          pool.mode === "draining" ? "Finishing current jobs. New exports will wait." :
          `Pepper handles approvals · ${connected} connected · ${active.length} in progress · ${attention.length} need attention`}</small>
      </div>
      {pool?.mode === "disabled" && button("activate", "Activate", !pool.ready || online.filter(w => w.availability === "ready").length !== 2)}
      {pool?.mode === "active" && button("deactivate", "Deactivate")}
      {pool?.mode === "draining" && <>{button("resumePool", "Resume pool", !pool.ready)}{button("release", "Finish disabling", !!active.length)}</>}
    </div>
    {pool?.workers.map(({status: s, availability}) => {
      const local = s.workerId === pool.workerId;
      return <div key={s.workerId} className="settings-row">
        <div><strong>{s.name}{local && " (this PC)"} · {availability === "adobe-unknown" ? "Adobe activity unknown" : availability.replace(/-/g, " ")}</strong>
          {availability === "offline" || availability === "unavailable" ?
            <small>Check the workspace connection and open Pepper on this PC.</small> :
            <small>CPU {percent(s.load.cpu)}{local && <> · GPU {percent(pool.gpu)}</>} · Encoder {percent(s.load.encoder)} · {s.load.freeMiB ?? "—"} MiB free</small>}
        </div>
        {local && pool.mode && (["paused","draining"].includes(availability) ? button("resume","Resume") :
          availability === "busy" ? button("drain","Drain") : button("pause","Pause"))}
      </div>;
    })}
    {pool?.mode && pool.mode !== "disabled" && pool.jobs.map(job => {
      const owner = pool.workers.find(w => w.status.workerId === job.workerId)?.status.name;
      const phase = job.stage === "publishing" ? "Saving review" : job.stage === "validating" ? "Checking review" : "Rendering";
      const label = job.state === "claimed" ? `${owner ?? "Worker"} · ${phase} ${job.progress}%` :
        job.state === "interrupted" ? "Interrupted · Waiting for safe recovery" :
        job.state === "needs-review" ? "Check the source and existing approvals before continuing" :
        job.state === "waiting-for-stable-input" ? "Waiting for export to finish" :
        job.state === "failed" ? "Render failed" : "Queued";
      return <div key={job.id} className="settings-row">
        <div><strong>{job.name}</strong><small>{label}</small></div>
        {job.state === "failed" && pool.mode === "active" && <button type="button" className="ghost" disabled={!!action}
          onClick={() => { selectJob(job.id); choose("retry"); report(""); }}>Retry</button>}
      </div>;
    })}
    {action === "deactivate" && <small>Finish current jobs, then choose Finish disabling before restarting the Docker watcher.</small>}
    {action === "activate" && <small>Keep the Docker watcher stopped while Pepper handles approvals.</small>}
    {action && pool && <form className="advanced-password-form" onSubmit={async event => {
      event.preventDefault();
      const request = {action, jobId, revision: pool.revision, password};
      enter(""); choose("");
      try { await invoke("approval_pool", {root, request}); }
      catch { report("Worker unavailable."); }
    }}>
      <input type="password" autoComplete="current-password" placeholder="Advanced mode password" aria-label="Confirm Advanced password" value={password} onChange={e => enter(e.target.value)} />
      <button className="ghost" disabled={!password}>Confirm {action === "release" ? "disable" : action === "resumePool" ? "resume pool" : action}</button>
      <button type="button" className="ghost" onClick={() => { choose(""); enter(""); }}>Cancel</button>
    </form>}
    {message && <p role="alert" className="settings-feedback">{message}</p>}
  </section>;
}
