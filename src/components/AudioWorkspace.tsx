import { useEffect, useRef, useState, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Check, Ellipsis, LoaderCircle, Square, X } from 'lucide-react';
import type { FileContextMenu } from './ClientFiles';
import type { ClientAsset } from './clientFileGroups';
import { mediaPathKey as key } from './filedAsset';
import {
  active,
  control,
  fail,
  nameOf,
  runAudio,
  useAudio,
  waitForClientAudio,
  type AudioDraft,
  type AudioReview,
} from './audioQueue';
import { startCameraSync } from './cameraSyncQueue';
import { AudioSetup, Panel, Warnings } from './AudioTools';
import { audioActions, draftAudio, microphone } from './audioSelection';
import { collapsePairedSelection } from './fileSelection';

function Sponge() {
  return (
    <svg className="au-sponge" viewBox="0 0 28 28" aria-hidden="true">
      <g className="bubble">
        <circle cx="7" cy="8.6" r="1.85" />
      </g>
      <g className="bubble">
        <circle cx="14" cy="7.7" r="2.6" />
      </g>
      <g className="bubble">
        <circle cx="21" cy="6.3" r="1.45" />
      </g>
      <g className="pad">
        <path d="M4 15C4 11 7 10.5 10 12Q14 14.5 18 12C21 10.5 24 11 24 15V20C24 24 21 25 18 23.5Q14 21 10 23.5C7 25 4 24 4 20Z M4 17C4 20 7 21 10 19.5Q14 17.5 18 19.5C21 21 24 20 24 17" />
        <g fill="currentColor" stroke="none">
          <circle cx="8" cy="15.5" r="1.35" />
          <circle cx="13.6" cy="16" r="1" />
          <circle cx="20" cy="15.4" r="1.25" />
        </g>
      </g>
    </svg>
  );
}

// Inspect each clean WAV once per listing, in sequence. The native audition
// command checks the sidecar, output and original hashes before returning a path.
function usePairs(clientPath: string, files?: ClientAsset[]) {
  const cache = useRef(new Map<string, { raw: string; signature: string }>());
  const [result, set] = useState<{ files: ClientAsset[]; pairs: Map<string, string> }>();
  useEffect(() => {
    if (!files) {
      cache.current.clear();
      return;
    }
    let cancelled = false;
    const paths = new Map(
      files.filter((f) => f.variant === 'Raw' && microphone(f)).map((f) => [key(f.path), f.path]),
    );
    const pairs = new Map<string, string>();
    const byPath = new Map(files.map((f) => [f.path, f]));
    const stamp = (f: ClientAsset, raw: ClientAsset) =>
      JSON.stringify([clientPath, f.size, f.modified_ms, raw.path, raw.size, raw.modified_ms]);
    for (const [path, entry] of cache.current) {
      const f = byPath.get(path),
        raw = byPath.get(entry.raw);
      if (!f || !raw || entry.signature !== stamp(f, raw)) {
        cache.current.delete(path);
        continue;
      }
      pairs.set(path, raw.path);
      if (!pairs.has(raw.path)) pairs.set(raw.path, path);
    }
    if (pairs.size) set({ files, pairs: new Map(pairs) });
    async function scan(list: ClientAsset[]) {
      for (const f of list) {
        if (cancelled) return;
        if (f.variant !== 'Clean' || !microphone(f) || !paths.size || pairs.has(f.path)) continue;
        try {
          const info = await invoke<{ choices: { path: string }[] }>('audio_command', {
            input: { command: 'audition', clientPath, path: f.path },
          });
          const raw = info.choices[0] && paths.get(key(info.choices[0].path));
          if (raw && !cancelled) {
            cache.current.set(f.path, { raw, signature: stamp(f, byPath.get(raw)!) });
            pairs.set(f.path, raw);
            if (!pairs.has(raw)) pairs.set(raw, f.path);
            set({ files: list, pairs: new Map(pairs) });
          }
        } catch {
          /* Unverified audio stays playable without a pairing. */
        }
      }
    }
    void scan(files);
    return () => {
      cancelled = true;
    };
  }, [clientPath, files]);
  return result && result.files === files ? result.pairs : new Map<string, string>();
}

export function useAudioWorkspace(
  clientPath: string,
  files: ClientAsset[] | undefined,
  selection: ClientAsset[],
  jump: (path: string) => void,
  focus: string | null = null,
  projectRoot = '',
) {
  const pairs = usePairs(clientPath, files);
  const { info, jobs, progress, checking, paused } = useAudio(!!files);
  const [setup, setSetup] = useState(false),
    [message, setMessage] = useState(''),
    [review, setReview] = useState<AudioReview>();
  const [batchWet, setBatchWet] = useState(100);
  const menu = useRef<HTMLDetailsElement>(null);
  const mounted = useRef(true);
  const afterCleanSync = useRef<string | null>(null);
  const selectionKey = JSON.stringify(selection.map((f) => f.path));
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    setBatchWet(100);
    if (menu.current) menu.current.open = false;
  }, [selectionKey]);
  const selected = new Set(selection.map((f) => f.path));
  const chosen = collapsePairedSelection(selection, pairs, focus);
  const actions = audioActions(chosen, pairs);
  const current = jobs.filter((j) => active(j) && key(j.plan.clean_dir).startsWith(key(clientPath) + '/'));
  const pending = checking.filter((d) => d.clientPath === clientPath);
  const inFlight = (path: string) =>
    pending.some((d) => d.tracks.some((t) => t.path === path)) ||
    current.some((j) =>
      j.plan.tracks.some((t) => key(t.source.path) === key(path) || key(t.output) === key(path)),
    );
  const busy = chosen.some((f) => inFlight(f.path));
  async function send(draft: AudioDraft, approval?: AudioReview) {
    if (menu.current) menu.current.open = false;
    if (!info?.installed || info.disabled) {
      afterCleanSync.current = null;
      setSetup(true);
      return;
    }
    setMessage('');
    setReview(undefined);
    try {
      const result = await runAudio(draft, approval);
      if (mounted.current) setReview(result);
      else if (result) fail('Open the client and check audio conflicts before retrying.');
      if (!result && afterCleanSync.current && projectRoot) {
        await waitForClientAudio(clientPath);
        const anchor = afterCleanSync.current;
        afterCleanSync.current = null;
        if (anchor) startCameraSync(projectRoot, clientPath, anchor);
      }
    } catch (e) {
      afterCleanSync.current = null;
      if (mounted.current) setMessage(String(e).replace(/^Error: /, ''));
      else fail(e);
    }
  }
  function run(_mode: 'clean', inputs = chosen, again = false, wet = 100) {
    void send(draftAudio(clientPath, inputs, 'clean', '', wet, again));
  }
  function startTimelineSync(cleanFirst: boolean) {
    const anchor = chosen.find((file) => file.path === focus) || chosen[0];
    if (!anchor) return;
    if (!projectRoot) {
      setMessage('Open this client from a project to sync.');
      return;
    }
    if (menu.current) menu.current.open = false;
    if (cleanFirst) {
      afterCleanSync.current = anchor.path;
      run('clean', chosen, false, batchWet);
      return;
    }
    startCameraSync(projectRoot, clientPath, anchor.path);
  }
  function presets(f: ClientAsset) {
    const again = pairs.has(f.path);
    return [100, 95, 90, 80].map((wet) => ({
      label: 'Dialogue V3.1 · ' + wet + '% wet' + (wet === 100 ? ' (default)' : ''),
      action: () => run('clean', [f], again, wet),
    }));
  }
  function row(f: ClientAsset, button: ReactNode, onContextMenu: FileContextMenu) {
    const pair = pairs.get(f.path);
    const related = !!pair && selected.has(pair) && !selected.has(f.path);
    const raw = f.variant === 'Raw';
    const job = current.find((j) => j.plan.tracks.some((t) => key(t.source.path) === key(f.path)));
    const checkingFile = pending.some((d) => d.tracks.some((t) => t.path === f.path));
    const p = job && progress[job.id];
    const cleaning = !paused && p?.file && key(p.file) === key(f.path);
    const label = checkingFile ? 'Checking audio…' : paused ? 'Paused' : p?.label || 'Queued';
    const cancel =
      job && 'Cancel ' + (job.files.length > 1 ? 'job · ' + job.files.length + ' recordings' : 'cleanup');
    return (
      <div
        key={f.path}
        className={'au-row' + (related ? ' related' : '') + (selected.has(f.path) ? ' selected' : '')}
      >
        {button}
        {job && (
          <button
            className="frameio-icon-button au-quick cancel"
            aria-label={cancel}
            title={cancel}
            onClick={() => void control('cancel', { batch_id: job.id })}
          >
            <Square size={11} fill="currentColor" />
          </button>
        )}
        {job || checkingFile ? (
          <span className="au-working" role="status" title={label} aria-label={label}>
            {cleaning ? <Sponge /> : <LoaderCircle size={14} className={paused ? '' : 'cf-spin'} />}
          </span>
        ) : (
          raw && (
            <button
              tabIndex={pair ? 0 : -1}
              className={'frameio-icon-button au-quick' + (pair ? ' verified' : '')}
              aria-label={(pair ? 'Jump to clean ' : 'Clean audio ') + f.name}
              title={(pair ? 'Jump to clean' : 'Clean audio') + ' · Right-click for wet mix'}
              onContextMenu={(e) => onContextMenu(e, f.name, presets(f))}
              onClick={() => (pair ? jump(pair) : run('clean', [f]))}
            >
              {pair ? <Check size={14} /> : <Sponge />}
            </button>
          )
        )}
        {job && (
          <progress
            className="frameio-upload-progress"
            aria-label={label}
            max={100}
            value={cleaning ? p.filePercent : p?.percent}
          />
        )}
      </div>
    );
  }
  const toolbar =
    actions &&
    (actions.duplicate ? (
      <small className="au-warn">Choose one version of {actions.duplicate.name}</small>
    ) : (
      <div className="au-batch">
        <small>
          {chosen.length} selected
          {actions.sync !== 'sync' && batchWet !== 100 ? ' · ' + batchWet + '% wet' : ''}
        </small>
        {actions.clean && (
          <button disabled={busy} onClick={() => run('clean', chosen, false, batchWet)}>
            Clean
          </button>
        )}
        <button
          className="au-primary"
          disabled={busy}
          onClick={() => startTimelineSync(actions.sync !== 'sync')}
        >
          {actions.sync === 'sync' ? 'Sync' : 'Clean & sync'}
        </button>
        <details
          ref={menu}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') e.currentTarget.open = false;
          }}
        >
          <summary title="Sync options" aria-label="Sync options">
            <Ellipsis size={16} />
          </summary>
          <div>
            {actions.sync !== 'sync' && (
              <label>
                Dialogue V3.1
                <select value={batchWet} onChange={(e) => setBatchWet(Number(e.target.value))}>
                  {[100, 95, 90, 80].map((w) => (
                    <option key={w} value={w}>
                      {w}% wet
                    </option>
                  ))}
                </select>
              </label>
            )}
            {actions.sync !== 'sync' && (
              <button disabled={busy} onClick={() => startTimelineSync(false)}>
                Sync only
              </button>
            )}
          </div>
        </details>
      </div>
    ));
  const feedback = (
    <>
      {message && (
        <div className="cf-error" role="alert">
          <span>{message}</span>
          <button className="frameio-icon-button" aria-label="Dismiss" onClick={() => setMessage('')}>
            <X size={13} />
          </button>
        </div>
      )}
      {setup && (
        <Panel title="Audio setup" close={() => setSetup(false)}>
          {info?.installed && !info.disabled ? (
            <button onClick={() => setSetup(false)}>Done</button>
          ) : (
            <AudioSetup />
          )}
        </Panel>
      )}
      {review && (
        <Panel title="Check audio" close={() => setReview(undefined)}>
          {review.draft.action !== 'sync' && <strong>Dialogue V3.1 · {review.draft.wet_percent ?? 100}% wet</strong>}
          <Warnings
            items={review.plan.warnings.filter(
              (w) => typeof w !== 'string' || !w.startsWith('Review replacement:'),
            )}
          />

          {review.plan.tracks
            .filter((t) => t.decision === 'replace')
            .map((t) => (
              <div key={t.output}>Archive and replace {nameOf(t.output)}</div>
            ))}
          {review.plan.sync?.decision === 'replace' && (
            <div>Archive and replace {nameOf(review.plan.sync.output)}</div>
          )}
          <footer>
            <button onClick={() => { afterCleanSync.current = null; setReview(undefined); }}>Cancel</button>
            {review.plan.blocked ? (
              <button
                onClick={() =>
                  void send({
                    ...review.draft,
                    replace_sync: review.plan.sync?.decision === 'replace',
                    tracks: review.draft.tracks.map((t, i) => ({
                      ...t,
                      reprocess:
                        t.reprocess ||
                        review.plan.tracks[i].decision === 'replace' ||
                        review.plan.warnings.some(
                          (w) =>
                            typeof w === 'string' &&
                            w.includes('Legacy or corrupt match') &&
                            w.toLowerCase().includes((nameOf(t.path) || '').replace(/\.[^.]+$/, '').toLowerCase()),
                        ),
                    })),
                  })
                }
              >
                Review changes
              </button>
            ) : (
              <button className="au-start" onClick={() => void send(review.draft, review)}>
                Confirm & start
              </button>
            )}
          </footer>
        </Panel>
      )}
    </>
  );
  return { pairs, row, toolbar, feedback, presets };
}
