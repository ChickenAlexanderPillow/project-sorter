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
  revision: string;
  workerId: string;
  workers: Row[];
  jobs: { name: string; id: string; state: string; progress: number }[];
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

const percent = (n: number | null) => n == null ? "—" : Math.round(n) + "%";

export function ApprovalWorker({ pool, root }: { pool?: Pool; root: string }) {
  const [jobId, selectJob] = useState<string>();
  const [action, choose] = useState("");
  const [password, enter] = useState("");
  const [message, report] = useState("");
  useEffect(() => { if (pool?.error) report(pool.error); }, [pool?.error]);
  useEffect(() => { choose(""); enter(""); report(""); }, [root, pool?.revision]);
  const online = pool?.workers.filter(w => w.availability !== "offline") ?? [];
  const active = pool?.jobs.filter(j => ["claimed", "interrupted"].includes(j.state)) ?? [];
  const button = (name: string, label: string, disabled = false) =>
    <button type="button" className="ghost" disabled={disabled || !!action} onClick={() => { selectJob(undefined); choose(name); report(""); }}>{label}</button>;
  return <section className="settings-group">
    <h4>Render pool</h4>
    <div className="settings-row">
      <div><strong>{!pool?.mode ? "Unavailable" : pool.mode === "disabled" ? "Disabled" : !pool.ready ? "Handover missing" : pool.mode === "active" ? "Active" : "Draining"}</strong>
        <small>{!pool?.mode ? "Waiting for the workspace and worker." :
          pool.mode === "disabled" ? pool.ready ? "Both computers must be ready." : "Waiting for watcher handover." :
          active.length + " running or interrupted · " + (pool.jobs.length - active.length) + " other jobs"}</small>
      </div>
      {pool?.mode === "disabled" && button("activate", "Activate", !pool.ready || online.filter(w => w.availability === "ready").length !== 2)}
      {pool?.mode === "active" && button("deactivate", "Deactivate")}
      {pool?.mode === "draining" && <>{button("resumePool", "Resume pool")}{button("release", "Finish disabling", !!active.length)}</>}
    </div>
    {pool?.workers.map(({status: s, availability}) => {
      const local = s.workerId === pool.workerId;
      return <div key={s.workerId} className="settings-row">
        <div><strong>{s.name}{local && " (this PC)"} · {availability === "adobe-unknown" ? "Adobe activity unknown" : availability.replace(/-/g, " ")}</strong>
          <small>CPU {percent(s.load.cpu)} · GPU encoder {percent(s.load.encoder)} · {s.load.freeMiB ?? "—"} MiB free{availability === "adobe-unknown" ? "" : " \u00b7 Adobe " + s.adobe}</small>
        </div>
        {local && pool.mode && (["paused","draining"].includes(availability) ? button("resume","Resume") :
          availability === "busy" ? button("drain","Drain") : button("pause","Pause"))}
      </div>;
    })}
    {pool?.mode && pool.mode !== "disabled" && pool.jobs.slice(0, 5).map(job =>
      <div key={job.id} className="settings-row">
        <div><strong>{job.name}</strong><small>{job.state === "claimed" ? "Rendering " + job.progress + "%" : job.state}</small></div>
        {job.state === "failed" && pool.mode === "active" && <button type="button" className="ghost" disabled={!!action}
          onClick={() => { selectJob(job.id); choose("retry"); report(""); }}>Retry</button>}
      </div>
    )}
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
