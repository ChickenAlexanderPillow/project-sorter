import { useEffect, useRef, useState } from 'react';
import { AudioLines, X, Pause, Play, ChevronDown, ChevronRight, ListChecks, MonitorPlay, TriangleAlert, Link2 } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { active, control, nameOf, setup, useAudio, type Job } from './audioQueue';
import { activeCameraSync, useCameraSyncJobs } from './cameraSyncQueue';
import type { CameraSyncJob } from './cameraSyncTypes';
import { Reveal, Warnings } from './AudioTools';
import { computerDisplayName, type ComputerNameMap } from './computerNames';
import type { Pool, RenderJob } from './ApprovalWorker';

function RetryRender({ job, workspace, revision }: { job: RenderJob; workspace: string; revision: string }) {
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!confirm) return <button onClick={() => setConfirm(true)}>Retry</button>;
  return <form className="aq-line" onSubmit={async event => {
    event.preventDefault();
    const input = event.currentTarget.elements.namedItem('password') as HTMLInputElement;
    const request = { action: 'retry', jobId: job.id, revision, password: input.value };
    input.value = '';
    setPending(true);
    try {
      await invoke('approval_pool', { root: workspace, request });
      setConfirm(false);
      setFailed(false);
    } catch { setFailed(true); }
    finally { setPending(false); }
  }}>
    <input autoFocus required type="password" name="password" autoComplete="off"
      aria-label="Advanced mode password" placeholder="Advanced mode password" />
    <button disabled={pending}>Confirm retry</button>
    <button type="button" onClick={() => setConfirm(false)}>Cancel</button>
    {failed && <span role="alert">Worker unavailable</span>}
  </form>;
}

export function Jobs({ workspace, pool, advanced, names }: {
  workspace: string; pool?: Pool; advanced: boolean; names: ComputerNameMap;
}) {
  const { jobs: allAudio, info, progress, paused, error, checking } = useAudio();
  const { jobs: syncJobs } = useCameraSyncJobs();
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => { void setup(); }, []);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open]);
  useEffect(() => { setOpen(false); setHistory(false); }, [workspace]);
  const enabled = info?.installed && !info.disabled;
  const jobs = enabled ? allAudio : [];
  const running = jobs.filter(j => j.state === 'running');
  const queued = jobs.filter(j => j.state === 'queued');
  const finished = jobs.filter(j => ['cancelled', 'canceled'].includes(j.state) ||
    (j.state === 'complete' && !j.warnings.length)).reverse();
  const issues = jobs.filter(j => !active(j) && !finished.includes(j));
  const online = pool?.workers.filter(w => !['offline', 'unavailable'].includes(w.availability)).length ?? 0;
  const live = pool?.mode === 'active' || pool?.mode === 'draining';
  const renders = live ? pool.jobs : [];
  const rendering = renders.filter(j => j.state === 'claimed');
  const waiting = renders.filter(j => ['queued', 'waiting-for-stable-input'].includes(j.state));
  const problems = renders.filter(j => !rendering.includes(j) && !waiting.includes(j));
  const completed = pool?.completed ?? [];
  const syncRunning = syncJobs.filter(activeCameraSync);
  const syncIssues = syncJobs.filter(job => job.state === 'failed');
  const syncDone = syncJobs.filter(job => job.state === 'complete');
  const past = completed.length + finished.length + syncDone.length;
  const busy = rendering.length + running.length + checking.length + syncRunning.length;
  const next = waiting.length + queued.length;
  const count = busy + next;
  const summary = [busy && busy + ' running', next && next + ' queued'].filter(Boolean).join(' · ');
  const poolError = pool?.error || (live && !pool.ready && 'Render pool stopped. Check handover in Advanced Settings.');
  const attention = Boolean(error || poolError || problems.length || issues.length || syncIssues.length);
  const pauseLabel = paused ? 'Resume audio on this PC' : 'Pause audio on this PC';

  function renderRow(job: RenderJob) {
    const owner = computerDisplayName(names, pool?.workers.find(w => w.status.workerId === job.workerId)?.status.name);
    const phase = job.stage === 'publishing' ? 'Saving review' : job.stage === 'validating' ? 'Checking review'
      : job.stage === 'claimed' ? 'Preparing' : 'Rendering';
    const labels: Record<string, string> = {
      claimed: phase + ' · ' + (owner || 'Worker'), interrupted: 'Interrupted · Waiting for safe recovery',
      'needs-review': 'Check source and existing approvals', failed: 'Render failed',
      'waiting-for-stable-input': 'Waiting for export to finish', queued: 'Queued', complete: 'Completed',
    };
    const title = [nameOf(job.client || ''), job.name].filter(Boolean).join(' · ');
    const running = job.state === 'claimed';
    return <li key={'render-' + job.id}>
      <div className="aq-line">
        <MonitorPlay size={13}/><strong title={title}>{title}</strong>
        {job.output && <Reveal path={workspace.replace(/[\\/]+$/, '') + '/' + job.output}/>}
      </div>
      <div className="aq-line">
        <span className="aq-client">{labels[job.state] || job.state}</span>
        {running && <span>{job.progress}%</span>}
      </div>
      {running && <progress aria-label={title} value={job.progress} max={100}/>}
      {advanced && job.state === 'failed' && pool?.mode === 'active' && pool.ready &&
        <RetryRender key={pool.revision} job={job} workspace={workspace} revision={pool.revision}/>}
    </li>;
  }

  function row(job: Job) {
    const p = progress[job.id];
    const command = (command: string, data = {}) => void control(command, { batch_id: job.id, ...data });
    const retry = ['partial', 'failed'].includes(job.state);
    const syncFailed = retry && job.plan.group && job.files.every(f => f.state === 'complete');
    const recording = job.plan.group || (job.files.length === 1 ? job.plan.tracks[0].name : job.files.length + ' recordings');
    const title = [nameOf(job.plan.client)?.replace(/_/g, ' '), recording].filter(Boolean).join(' · ');
    const stage = job.state === 'complete' ? job.warnings.length ? 'Check alignment' : 'Verified'
      : job.state === 'running' ? p?.label.split(' · ')[0] || 'Preparing'
      : syncFailed ? 'Sync failed' : job.state;
    return <li key={'audio-' + job.id}>
      <details>
        <summary>
          <span className="aq-line">
            <AudioLines size={13}/><strong title={title}>{title}</strong><ChevronRight size={13}/>
          </span>
          <span className="aq-line"><span className="aq-client aq-stage">{stage} · This PC</span>
            {job.state === 'running' && <span>{Math.floor(p?.percent ?? 0)}%</span>}
          </span>
          {job.state === 'running' && <progress aria-label={title} value={p?.percent ?? 0} max={100}/>}
        </summary>
        <div className="aq-line">
          {active(job) && <button aria-label={'Cancel ' + title} onClick={() => command('cancel')}><X size={14}/>Cancel job</button>}
          {job.state === 'interrupted' && <button onClick={() => command('resume')}>Resume</button>}
          {syncFailed && <button onClick={() => command('retry', { sync_only: true })}>Retry sync</button>}
        </div>
        {job.files.map((file, index) => {
          const name = nameOf(file.output || job.plan.tracks[index].name);
          const current = p?.file && nameOf(p.file) === job.plan.tracks[index].name;
          if (name === title && !file.error && !file.output && !retry) return null;
          return <div key={index}>
            <div className="aq-line aq-file">
              <span title={name}>{name}</span>
              {current && p.filePercent != null && active(job) ? <small>{Math.floor(p.filePercent)}%</small>
                : job.files.length > 1 && file.state !== 'pending' && <small>{file.state}</small>}
              {retry && file.state !== 'complete' && <button onClick={() => command('retry', { index })}>Retry</button>}
              {file.output && <Reveal path={file.output}/>}
            </div>
            {file.error && <div className="au-warn">{file.error}</div>}
          </div>;
        })}
        {job.sync_output && <div className="aq-line aq-file"><span>{nameOf(job.sync_output)}</span><Reveal path={job.sync_output}/></div>}
        {job.error && <div className="au-warn">{job.error}</div>}
        <Warnings items={job.warnings}/>
      </details>
    </li>;
  }
  function syncRow(job: CameraSyncJob) {
    const client = nameOf(job.clientPath)?.replace(/_/g, ' ') || 'Client';
    const anchor = nameOf(job.anchorPath) || 'media';
    const title = `${client} · ${anchor}`;
    const stage = job.state === 'running' ? 'Matching' : job.state === 'complete' ? 'Synced' : 'Sync failed';
    return <li key={'sync-' + job.id}>
      <div className="aq-line">
        <Link2 size={13}/><strong title={title}>{title}</strong>
      </div>
      <div className="aq-line">
        <span className="aq-client">{stage} · This PC</span>
      </div>
      {job.report?.otio_path && <div className="aq-line aq-file"><span>{nameOf(job.report.otio_path)}</span><Reveal path={job.report.otio_path}/></div>}
      {job.error && <div className="au-warn">{job.error}</div>}
    </li>;
  }
  const label = ['Jobs', summary, attention && 'Needs attention'].filter(Boolean).join(' · ');
  return <div className="aq" ref={root}>
    <button ref={trigger} type="button" className="window-control jobs-trigger"
      aria-expanded={open} aria-controls="jobs-menu" aria-label={label} data-pepper-tooltip={label}
      onClick={() => setOpen(!open)}>
      <ListChecks size={17} aria-hidden="true"/>
      {(count > 0 || attention) && <span className="jobs-dot" data-attention={attention} aria-hidden="true"/>}
    </button>
    {open && <section id="jobs-menu" className="aq-menu" aria-label="Jobs">
      <header className="aq-line"><strong>Jobs</strong>{summary}</header>
      <div className="aq-scroll">
        {attention && <>
          <div className="aq-line aq-section aq-issues"><TriangleAlert size={14}/>Needs attention</div>
          {poolError && <div className="au-warn" role="alert">{poolError}</div>}
          {error && <div className="au-warn" role="alert">{error}</div>}
          <ul>{problems.map(renderRow)}{issues.map(row)}{syncIssues.map(syncRow)}</ul>
        </>}
        {renders.length > problems.length && <>
          <div className="aq-line aq-section"><MonitorPlay size={15}/><strong>Render pool</strong>
            {pool?.mode === 'draining' && 'Draining · '}{online} {online === 1 ? 'PC' : 'PCs'} online
          </div>
          <ul>{rendering.map(renderRow)}{waiting.map(renderRow)}</ul>
        </>}
        {enabled && (running.length + queued.length + checking.length > 0 || paused) && <>
          <div className="aq-line aq-section">
            <AudioLines size={15}/><strong>Audio</strong>{paused && 'Paused'}
            {(paused || running.length + queued.length > 0) && <button aria-label={pauseLabel} title={pauseLabel} onClick={() => void control(paused ? 'resume' : 'pause')}>
              {paused ? <Play size={14}/> : <Pause size={14}/>}
            </button>}
          </div>
          {checking.map((d, i) => <div className="aq-note" key={i}>Checking {d.tracks.length === 1 ? nameOf(d.tracks[0].path) : d.tracks.length + ' recordings'}…</div>)}
          <ul>{running.map(row)}{queued.map(row)}</ul>
        </>}
        {syncRunning.length > 0 && <>
          <div className="aq-line aq-section"><Link2 size={15}/><strong>Sync</strong></div>
          <ul>{syncRunning.map(syncRow)}</ul>
        </>}
        {!count && !attention && <div className="aq-note">No jobs in progress</div>}
        {past > 0 && <button className="aq-history" aria-expanded={history} onClick={() => setHistory(!history)}>
          {history ? <ChevronDown size={13}/> : <ChevronRight size={13}/>} Completed · {past}
        </button>}
        {history && <ul>{completed.map(renderRow)}{finished.map(row)}{syncDone.map(syncRow)}</ul>}
      </div>
    </section>}
  </div>;
}
