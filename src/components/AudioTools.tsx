import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AudioLines, X, FolderOpen, Pause, Play, ChevronDown, ChevronRight } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { active, control, fail, nameOf, setup, useAudio, type Job, type Warning } from './audioQueue';

import './AudioTools.css';

export function Panel({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [close]);
  return createPortal(
    <div
      className="au-back"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section role="dialog" aria-modal="true" aria-label={title} className="au-panel">
        <header>
          <strong>{title}</strong>
          <button aria-label="Close" onClick={close}>
            <X size={16} />
          </button>
        </header>
        {children}
      </section>
    </div>,
    document.body,
  );
}
export function Warnings({ items }: { items: Warning[] }) {
  return (
    <>
      {items.map((w, i) => (
        <div className="au-warn" key={i}>
          {typeof w === 'string'
            ? w
            : 'Low confidence · ' +
              nameOf(w.track) +
              ' against ' +
              nameOf(w.reference) +
              ' · ' +
              w.samples +
              ' samples (' +
              (w.samples / 48).toFixed(2) +
              ' ms), estimate ' +
              w.estimated_samples +
              '. Check alignment.'}
        </div>
      ))}
    </>
  );
}
export function AudioSetup({ integration = false }: { integration?: boolean }) {
  const { info, busy, setupError, setup: percent } = useAudio();
  const update = info?.updateAvailable;
  const status = busy
    ? percent === undefined ? 'Checking\u2026'
      : (percent < 50 ? update ? 'Updating' : 'Installing' : 'Verifying') + ' \u00b7 ' + percent + '%'
    : info?.disabled ? 'Disabled'
    : update ? 'Update required'
    : info?.installed ? 'Installed on this PC' : 'Install from NAS \u00b7 4.4 GB';
  return (
    <section className={integration ? 'integration-provider au-setup' : 'au-setup'} aria-label="Audio cleanup & sync">
      <div className={integration ? 'integration-heading' : 'settings-row'}>
        {integration && <AudioLines size={18} aria-hidden="true" />}
        <div>
          <strong>Audio cleanup & sync</strong>
          <small role="status">{status}</small>
        </div>
        <div className="au-buttons">
          {(info?.installed || update) && (
            <button
              className="ghost"
              disabled={busy}
              onClick={() => void setup(info?.disabled ? 'enable' : 'disable')}
            >
              {info?.disabled ? 'Enable' : 'Disable'}
            </button>
          )}
          {info?.rollback && (
            <button className="ghost" disabled={busy} onClick={() => void setup('rollback')}>
              Roll back
            </button>
          )}
          {!(update && info?.disabled) && (
            <button className="ghost" disabled={busy} onClick={() => void setup(update ? 'update' : 'install')}>
              {update ? 'Retry update' : info?.installed ? 'Repair' : 'Install'}
            </button>
          )}
        </div>
      </div>
      {busy && <progress aria-label="Audio setup" value={percent} max={100} />}
      {setupError && (
        <div role="alert" className="au-warn">
          {setupError}
        </div>
      )}
    </section>
  );
}
export function AudioQueue() {
  const { jobs, info, progress, paused, error, checking } = useAudio();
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
  if (!info?.installed || info.disabled) return null;
  const running = jobs.filter(j => j.state === 'running');
  const queued = jobs.filter(j => j.state === 'queued');
  const finished = jobs.filter(j => j.state === 'complete' && !j.warnings.length).reverse();
  const issues = jobs.filter(j => !active(j) && (j.state !== 'complete' || j.warnings.length));
  const count = running.length + queued.length + checking.length;
  const status = paused ? 'Paused' : running.length ? Math.floor(progress[running[0].id]?.percent ?? 0) + '%'
    : checking.length ? 'Checking' : queued.length ? queued.length + ' queued' : error || issues.length ? 'Review' : 'Idle';
  const pauseLabel = paused ? 'Resume queue' : 'Pause queue';
  function row(job: Job) {
    const p = progress[job.id];
    const command = (command: string, data = {}) => void control(command, { batch_id: job.id, ...data });
    const retry = ['partial', 'failed'].includes(job.state);
    const syncFailed = retry && job.plan.group && job.files.every(f => f.state === 'complete');
    const title = job.plan.group || (job.files.length === 1 ? job.plan.tracks[0].name : job.files.length + ' recordings');
    const stage = job.state === 'complete' ? job.warnings.length ? 'Check alignment' : 'Verified'
      : job.state === 'running' ? (p?.label.split(' · ')[0] || 'Preparing') + ' · ' + Math.floor(p?.percent ?? 0) + '%'
      : syncFailed ? 'Sync failed' : job.state;
    return <li key={job.id}>
      <div className="aq-line">
        <strong title={title}>{title}</strong>
        <span className="aq-stage">{stage}</span>
        {active(job) && <button aria-label={'Cancel ' + title} title="Cancel job" onClick={() => command('cancel')}><X size={14}/></button>}
        {job.state === 'interrupted' && <button onClick={() => command('resume')}>Resume</button>}
        {syncFailed && <button onClick={() => command('retry', { sync_only: true })}>Retry sync</button>}
      </div>
      <div className="aq-client" title={job.plan.client}>{job.plan.client.replace(/_/g, ' ')}</div>
      {job.state === 'running' && <progress aria-label={title} value={p?.percent ?? 0} max={100}/>}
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
    </li>;
  }
  return <div className="aq" ref={root}>
    <button ref={trigger} className="au-status" aria-label="Audio queue" aria-expanded={open}
      aria-controls="audio-queue" title="Audio queue" onClick={() => setOpen(!open)}>
      <AudioLines size={15}/> Audio <span>{status}</span><ChevronDown size={12}/>
    </button>
    {open && <section id="audio-queue" className="aq-menu" aria-label="Audio queue">
      <header className="aq-line">
        <strong>Audio queue</strong>
        <span>{paused ? 'Paused' : count ? count + ' active' : ''}</span>
        <button aria-label={pauseLabel} title={pauseLabel} onClick={() => void control(paused ? 'resume' : 'pause')}>
          {paused ? <Play size={14} fill="currentColor"/> : <Pause size={14} fill="currentColor"/>}
        </button>
      </header>
      <div className="aq-scroll">
        {error && <div className="au-warn" role="alert">{error}</div>}
        {checking.map((d, i) => <div className="aq-note" key={i}>Checking {d.tracks.length === 1 ? nameOf(d.tracks[0].path) : d.tracks.length + ' recordings'}…</div>)}
        {!count && !issues.length && !error && !history && <div className="aq-note">No audio jobs queued</div>}
        <ul>{running.map(row)}{queued.map(row)}{issues.map(row)}</ul>
        {finished.length > 0 && <button className="aq-history" aria-expanded={history} onClick={() => setHistory(!history)}>
          {history ? <ChevronDown size={13}/> : <ChevronRight size={13}/>} Completed · {finished.length}
        </button>}
        {history && <ul>{finished.map(row)}</ul>}
      </div>
    </section>}
  </div>;
}
export function Reveal({ path }: { path: string }) {
  return (
    <button
      title="Show in Explorer"
      aria-label={'Reveal ' + nameOf(path)}
      onClick={() => void invoke('open_file_location', { path }).catch(fail)}
    >
      <FolderOpen size={14} />
    </button>
  );
}
