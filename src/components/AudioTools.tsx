import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AudioLines, X, FolderOpen } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { active, control, fail, nameOf, setup, useAudio, type Warning } from './audioQueue';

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
  const status = busy
    ? percent === undefined ? 'Checking…' : (percent < 50 ? 'Installing' : 'Verifying') + ' · ' + percent + '%'
    : info?.installed
      ? info.disabled ? 'Disabled' : 'Installed on this PC'
      : 'Install from NAS · 4.4 GB';
  return (
    <section className={integration ? 'integration-provider au-setup' : 'au-setup'} aria-label="Audio cleanup & sync">
      <div className={integration ? 'integration-heading' : 'settings-row'}>
        {integration && <AudioLines size={18} aria-hidden="true" />}
        <div>
          <strong>Audio cleanup & sync</strong>
          <small role="status">{status}</small>
        </div>
        <div className="au-buttons">
          {info?.installed && (
            <button
              className="ghost"
              disabled={busy}
              onClick={() => void setup(info.disabled ? 'enable' : 'disable')}
            >
              {info.disabled ? 'Enable' : 'Disable'}
            </button>
          )}
          {info?.rollback && (
            <button className="ghost" disabled={busy} onClick={() => void setup('rollback')}>
              Roll back
            </button>
          )}
          <button className="ghost" disabled={busy} onClick={() => void setup('install')}>
            {info?.installed ? 'Repair' : 'Install'}
          </button>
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
  const { jobs, info, progress, paused, background, error, checking } = useAudio();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    void setup();
  }, []);
  const current = jobs.find((j) => j.state === 'running') || jobs.find(active);
  const [history, setHistory] = useState(false);
  const finished = jobs.filter((j) => j.state === 'complete' && !j.warnings.length);
  const openJobs = jobs.filter((j) => !finished.includes(j)).sort((a, b) => Number(active(b)) - Number(active(a)));
  const pct = current ? Math.floor(progress[current.id]?.percent || 0) : 0;
  if (!info?.installed || info.disabled) return null;
  return (
    <>
      <button
        className="au-status"
        aria-label="Audio queue"
        title="Audio queue"
        onClick={() => {
          setOpen(true);
        }}
      >
        <AudioLines size={15} />
        {current ? (paused ? 'Paused' : pct + '%') : checking.length ? '…' : error || openJobs.length ? '!' : ''}
      </button>
      {open && (
        <Panel title="Audio queue" close={() => setOpen(false)}>
          <div className="au-line">
            <select
              aria-label="GPU mode"
              value={background ? 'background' : 'performance'}
              onChange={(e) => void control('background', { enabled: e.target.value === 'background' })}
            >
              <option value="performance">Performance</option>
              <option value="background">Background</option>
            </select>
            <button onClick={() => void control(paused ? 'resume' : 'pause')}>
              {paused ? 'Resume queue' : 'Pause queue'}
            </button>
          </div>
          {error && <div className="au-warn">{error}</div>}
          {checking.map((d, i) => (
            <small key={i}>
              Checking {d.tracks.length === 1 ? nameOf(d.tracks[0].path) : d.tracks.length + ' recordings'}…
            </small>
          ))}
          {!jobs.length && !checking.length && <small>No jobs yet</small>}
          {finished.length > 0 && (
            <button onClick={() => setHistory(!history)} aria-expanded={history}>
              {history ? 'Hide history' : 'History'} · {finished.length}
            </button>
          )}
          <div className="au-list">
            {[...openJobs, ...(history ? finished.reverse() : [])].map((job) => {
              const p = progress[job.id];
              const command = (command: string, data = {}) => void control(command, { batch_id: job.id, ...data });
              const retry = ['partial', 'failed'].includes(job.state);
              return (
                <div className="au-track" key={job.id}>
                  <div className="au-line">
                    <strong>
                      {job.plan.client} ·{' '}
                      {job.plan.group || (job.files.length === 1 ? job.plan.tracks[0].name : 'Cleanup')}
                    </strong>
                    <small>
                      {job.state === 'complete'
                        ? job.warnings.length
                          ? 'Check alignment'
                          : 'Verified'
                        : job.state === 'running'
                          ? p?.label || 'Preparing'
                          : retry && job.plan.group && job.files.every((f) => f.state === 'complete')
                            ? 'Sync failed'
                            : job.state}
                    </small>
                    {active(job) && <button onClick={() => command('cancel')}>Cancel</button>}
                    {job.state === 'interrupted' && <button onClick={() => command('resume')}>Resume job</button>}
                    {retry && job.plan.group && job.files.every((f) => f.state === 'complete') && (
                      <button onClick={() => command('retry', { sync_only: true })}>Retry sync</button>
                    )}
                  </div>
                  {active(job) && <progress value={p?.percent || 0} max={100} />}
                  {job.files.map((f, index) => (
                    <div className="au-line" key={index}>
                      <span>
                        {nameOf(f.output || job.plan.tracks[index].name)}
                        {f.state === 'pending' ? '' : ' · ' + f.state}
                      </span>
                      {f.error && <small className="au-warn">{f.error}</small>}
                      {retry && f.state !== 'complete' && (
                        <button onClick={() => command('retry', { index })}>Retry</button>
                      )}
                      {f.output && <Reveal path={f.output} />}
                    </div>
                  ))}
                  {job.sync_output && (
                    <div className="au-line">
                      <span>{nameOf(job.sync_output)}</span>
                      <Reveal path={job.sync_output} />
                    </div>
                  )}
                  {job.error && <div className="au-warn">{job.error}</div>}
                  <Warnings items={job.warnings} />
                </div>
              );
            })}
          </div>
        </Panel>
      )}
    </>
  );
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
