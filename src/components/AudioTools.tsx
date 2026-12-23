import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AudioLines, X, FolderOpen } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { fail, nameOf, setup, useAudio, type Warning } from './audioQueue';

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
