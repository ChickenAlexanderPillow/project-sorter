import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, FileVideo, Headphones, LayoutGrid, LoaderCircle, X } from 'lucide-react';
import type { ClientInfo } from '../App';
import { companyLabel } from './clientIdentity';
import { parseClientLabel, videoLabel } from './ClientLabel';
import { compactTypeName } from './clientTypes';
import {
  actionNeedsAnchor,
  canClean,
  canSync,
  confirmReady,
  countLabel,
  selectAllClientPaths,
  toggleClientPath,
  type BatchAction,
  type ClientMediaSummary,
} from './batchSelection';
import { loadClientMedia, runBatchSelection, scoreClientAnchorSuggestion } from './batchQueue';
import { SyncMediaDigest } from './SyncMediaDigest.tsx';
import './BatchView.css';
import './CameraSync.css';

type CardState = {
  client: ClientInfo;
  summary?: ClientMediaSummary;
  error?: string;
  loading: boolean;
};

type ConfirmCard = {
  client: ClientInfo;
  summary: ClientMediaSummary;
  included: boolean;
  anchorPath: string | null;
  anchorLocked: boolean;
  scoring: boolean;
};

type BatchFilter = 'all' | 'ready' | 'needs';

const ACTIONS: { id: BatchAction; label: string }[] = [
  { id: 'clean', label: 'Clean all raw audio' },
  { id: 'sync', label: 'Sync all raw audio' },
  { id: 'clean_sync', label: 'Clean and Sync' },
];

function clientTitle(client: ClientInfo) {
  const company = companyLabel(client.identity) || parseClientLabel(client.name).name;
  const guest = videoLabel(client.identity, client.displayNumber);
  return guest ? `${company} · ${guest}` : company;
}

function cardStatus(card?: CardState) {
  if (!card || card.loading) return { id: 'loading', label: 'Counting media' };
  if (card.error) return { id: 'error', label: 'Could not read media' };
  if (!card.summary) return { id: 'empty', label: 'No media yet' };
  if (canSync(card.summary) || canClean(card.summary)) return { id: 'ready', label: 'Ready' };
  if (!card.summary.files.length) return { id: 'empty', label: 'No media yet' };
  return { id: 'needs', label: 'Needs media' };
}

function matchesFilter(card: CardState | undefined, filter: BatchFilter) {
  if (filter === 'all') return true;
  const status = cardStatus(card).id;
  if (filter === 'ready') return status === 'ready';
  return status === 'needs' || status === 'empty' || status === 'error';
}

export function BatchView({
  active,
  projectRoot,
  clients,
  typeNames,
}: {
  active: boolean;
  projectRoot: string;
  clients: ClientInfo[];
  typeNames: Record<string, string>;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [cards, setCards] = useState<Record<string, CardState>>({});
  const [confirm, setConfirm] = useState<{ action: BatchAction; cards: ConfirmCard[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [filter, setFilter] = useState<BatchFilter>('all');
  const visible = clients.filter((client) => client.status !== 'Not a client');
  const visiblePaths = visible.map((client) => client.path);
  const selectedVisible = selected.filter((path) => visiblePaths.includes(path));
  const listed = visible.filter((client) => matchesFilter(cards[client.path], filter));
  const loadingCount = visible.filter((client) => cards[client.path]?.loading !== false).length;
  const readyCount = visible.filter((client) => cardStatus(cards[client.path]).id === 'ready').length;

  useEffect(() => {
    if (!active) {
      setConfirm(null);
      return;
    }
    let cancelled = false;
    setCards((current) => {
      const next = { ...current };
      for (const client of visible) {
        if (!next[client.path]) next[client.path] = { client, loading: true };
        else next[client.path] = { ...next[client.path], client };
      }
      return next;
    });
    void Promise.all(
      visible.map(async (client) => {
        try {
          const summary = await loadClientMedia(projectRoot, client.path);
          if (!cancelled) {
            setCards((current) => ({
              ...current,
              [client.path]: { client, summary, loading: false },
            }));
          }
        } catch (error) {
          if (!cancelled) {
            setCards((current) => ({
              ...current,
              [client.path]: { client, loading: false, error: String(error).replace(/^Error: /, '') },
            }));
          }
        }
      }),
    );
    return () => {
      cancelled = true;
    };
  }, [active, projectRoot, visiblePaths.join('\0')]);

  useEffect(() => {
    setSelected((current) => current.filter((path) => visiblePaths.includes(path)));
  }, [visiblePaths.join('\0')]);
  useEffect(() => {
    if (active) root.current?.focus();
  }, [active]);

  const selectedCards = useMemo(
    () => selectedVisible.map((path) => cards[path]).filter(Boolean),
    [selectedVisible, cards],
  );

  function openConfirm(action: BatchAction) {
    const next: ConfirmCard[] = [];
    for (const path of selectedVisible) {
      const card = cards[path];
      if (!card?.summary) continue;
      next.push({
        client: card.client,
        summary: card.summary,
        included: true,
        anchorPath: actionNeedsAnchor(action) ? card.summary.suggestedAnchor?.path ?? null : null,
        anchorLocked: false,
        scoring: actionNeedsAnchor(action),
      });
    }
    if (!next.length) {
      setMessage('Wait for media counts before starting a batch.');
      return;
    }
    setMessage('');
    setConfirm({ action, cards: next });
    if (actionNeedsAnchor(action)) void scoreConfirmCards(next);
  }

  async function scoreConfirmCards(cardsToScore: ConfirmCard[]) {
    await Promise.all(
      cardsToScore.map(async (card) => {
        try {
          const summary = await scoreClientAnchorSuggestion(projectRoot, card.client.path, card.summary);
          setConfirm((current) => {
            if (!current) return current;
            return {
              ...current,
              cards: current.cards.map((item) => {
                if (item.client.path !== card.client.path) return item;
                const suggested = summary.suggestedAnchor?.path ?? null;
                return {
                  ...item,
                  summary,
                  scoring: false,
                  anchorPath: item.anchorLocked ? item.anchorPath : suggested,
                };
              }),
            };
          });
          setCards((current) => {
            const existing = current[card.client.path];
            if (!existing) return current;
            return { ...current, [card.client.path]: { ...existing, summary } };
          });
        } catch {
          setConfirm((current) =>
            current
              ? {
                  ...current,
                  cards: current.cards.map((item) =>
                    item.client.path === card.client.path ? { ...item, scoring: false } : item,
                  ),
                }
              : current,
          );
        }
      }),
    );
  }

  async function fire() {
    if (!confirm || busy) return;
    if (confirm.cards.some((card) => card.included && card.scoring)) return;
    if (!confirmReady(confirm.action, confirm.cards)) return;
    setBusy(true);
    setMessage('');
    try {
      await runBatchSelection({
        projectRoot,
        action: confirm.action,
        cards: confirm.cards.map((card) => ({
          clientPath: card.client.path,
          summary: card.summary,
          anchorPath: card.anchorPath,
          included: card.included,
        })),
      });
      setConfirm(null);
      setSelected([]);
    } catch (error) {
      setMessage(String(error).replace(/^Error: /, ''));
    } finally {
      setBusy(false);
    }
  }

  if (!active) return null;

  return (
    <div
      className="batch-view"
      ref={root}
      tabIndex={0}
      aria-label="Batch clients"
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
          event.preventDefault();
          setSelected(selectAllClientPaths(visiblePaths));
        }
        if (event.key === 'Escape') {
          if (confirm) setConfirm(null);
          else setSelected([]);
        }
      }}
    >
      <header className="batch-header">
        <div className="batch-heading">
          <h2>Batch</h2>
          <p>
            {visible.length} {visible.length === 1 ? 'client' : 'clients'}
            {loadingCount ? ` · ${loadingCount} counting` : ` · ${readyCount} ready`}
            {selectedVisible.length ? ` · ${selectedVisible.length} selected` : ''}
          </p>
        </div>
        <div className="batch-actions">
          {ACTIONS.map((action) => (
            <button
              key={action.id}
              type="button"
              disabled={!selectedVisible.length || selectedCards.some((card) => card.loading)}
              onClick={() => openConfirm(action.id)}
            >
              {action.label}
            </button>
          ))}
        </div>
      </header>
      <div className="batch-toolbar">
        <label className="batch-select-all">
          <input
            type="checkbox"
            checked={visible.length > 0 && selectedVisible.length === visible.length}
            onChange={() =>
              setSelected(selectedVisible.length === visible.length ? [] : selectAllClientPaths(visiblePaths))
            }
          />
          {selectedVisible.length ? `${selectedVisible.length} selected` : 'Select clients'}
        </label>
        <div className="batch-filters" role="group" aria-label="Filter clients">
          {([
            ['all', 'All'],
            ['ready', 'Ready'],
            ['needs', 'Needs media'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {message && !confirm && (
        <div className="batch-message" role="alert">
          <span>{message}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setMessage('')}>
            <X size={13} />
          </button>
        </div>
      )}
      {!visible.length ? (
        <div className="batch-empty">
          <LayoutGrid size={22} />
          <strong>No clients in this project</strong>
          <span>Add a client to run Clean or Sync across the project.</span>
        </div>
      ) : !listed.length ? (
        <div className="batch-empty">
          <LayoutGrid size={22} />
          <strong>{filter === 'ready' ? 'No clients are ready yet' : 'Every listed client has media to work with'}</strong>
          <span>Change the filter to see the rest of this project.</span>
        </div>
      ) : (
        <div className="batch-grid">
          {listed.map((client) => {
            const card = cards[client.path];
            const checked = selectedVisible.includes(client.path);
            const type = client.client_type?.trim() || parseClientLabel(client.name).type;
            const status = cardStatus(card);
            const preview = card?.summary?.suggestedAnchor || card?.summary?.rawVideo[0] || card?.summary?.rawAudio[0] || null;
            return (
              <article key={client.path} className={`batch-card${checked ? ' selected' : ''}`}>
                <label className="batch-card-check">
                  <input
                    type="checkbox"
                    checked={checked}
                    aria-label={`Select ${clientTitle(client)}`}
                    onChange={() => setSelected((current) => toggleClientPath(current, client.path))}
                  />
                </label>
                <button
                  type="button"
                  className="batch-card-body"
                  onClick={() => setSelected((current) => toggleClientPath(current, client.path))}
                >
                  <span className="batch-card-visual">
                    {preview ? (
                      <SyncMediaDigest file={preview} clientPath={client.path} size="banner" />
                    ) : (
                      <span className="batch-card-placeholder" aria-hidden="true">
                        {card?.loading ? <LoaderCircle size={16} className="cf-spin" /> : <FileVideo size={16} />}
                      </span>
                    )}
                  </span>
                  <span className="batch-card-copy">
                    <span className="batch-card-title">
                      <strong>{clientTitle(client)}</strong>
                      <em className={`batch-status batch-status-${status.id}`}>
                        {status.id === 'loading' && <LoaderCircle size={11} className="cf-spin" />}
                        {status.label}
                      </em>
                    </span>
                    <small>{type ? compactTypeName(type, typeNames) : 'Client'}</small>
                    {card?.summary && (
                      <span className="batch-card-counts">
                        <span><FileVideo size={11} aria-hidden="true" />{card.summary.rawVideo.length} video</span>
                        <span><Headphones size={11} aria-hidden="true" />{card.summary.rawAudio.length} audio</span>
                      </span>
                    )}
                    {card?.error && <span className="batch-card-error">{card.error}</span>}
                    {card?.summary?.suggestedAnchor && (
                      <span className="batch-card-anchor">Suggested anchor · {card.summary.suggestedAnchor.name}</span>
                    )}
                    {card?.summary && !card.summary.suggestedAnchor && !card.loading && (
                      <span className="batch-card-anchor">{countLabel(card.summary)}</span>
                    )}
                  </span>
                </button>
              </article>
            );
          })}
        </div>
      )}
      {confirm && (
        <div className="batch-confirm-back" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setConfirm(null); }}>
          <section className="batch-confirm" role="dialog" aria-modal="true" aria-label="Confirm batch">
            <header>
              <div>
                <strong>{ACTIONS.find((action) => action.id === confirm.action)?.label}</strong>
                <p className="batch-confirm-kicker">Review each client, then confirm the batch.</p>
              </div>
              <button type="button" aria-label="Close" disabled={busy} onClick={() => setConfirm(null)}>
                <X size={16} />
              </button>
            </header>
            <p>
              {actionNeedsAnchor(confirm.action)
                ? 'Each client syncs on its own. Confirm the highlighted anchor, or pick another file on that card.'
                : 'Each client is cleaned on its own. No files are mixed across clients.'}
            </p>
            <div className="batch-confirm-grid">
              {confirm.cards.map((card) => {
                const suggested = card.summary.suggestedAnchor?.path;
                const preview = card.summary.syncMedia.find((file) => file.path === card.anchorPath) || card.summary.suggestedAnchor;
                return (
                  <article key={card.client.path} className={`batch-confirm-card${card.included ? '' : ' skipped'}`}>
                    <label className="batch-card-check">
                      <input
                        type="checkbox"
                        checked={card.included}
                        aria-label={`Include ${clientTitle(card.client)}`}
                        onChange={() =>
                          setConfirm((current) =>
                            current
                              ? {
                                  ...current,
                                  cards: current.cards.map((item) =>
                                    item.client.path === card.client.path ? { ...item, included: !item.included } : item,
                                  ),
                                }
                              : current,
                          )
                        }
                      />
                      {preview && <SyncMediaDigest file={preview} clientPath={card.client.path} size="row" />}
                      <strong>{clientTitle(card.client)}</strong>
                    </label>
                    <small>{countLabel(card.summary)}</small>
                    {actionNeedsAnchor(confirm.action) && card.scoring && (
                      <span className="batch-card-status">
                        <LoaderCircle size={13} className="cf-spin" /> Scoring anchors
                      </span>
                    )}
                    {actionNeedsAnchor(confirm.action) && (
                      <div className="batch-anchor-list" role="listbox" aria-label={`Anchor for ${clientTitle(card.client)}`}>
                        {card.summary.syncMedia.map((file) => {
                          const activeAnchor = card.anchorPath === file.path;
                          const suggestedFile = suggested === file.path;
                          return (
                            <button
                              key={file.path}
                              type="button"
                              role="option"
                              aria-selected={activeAnchor}
                              className={`batch-anchor${activeAnchor ? ' chosen' : ''}${suggestedFile ? ' suggested' : ''}`}
                              onClick={() =>
                                setConfirm((current) =>
                                  current
                                    ? {
                                        ...current,
                                        cards: current.cards.map((item) =>
                                          item.client.path === card.client.path
                                            ? {
                                                ...item,
                                                included: true,
                                                anchorLocked: true,
                                                anchorPath: item.anchorPath === file.path ? null : file.path,
                                              }
                                            : item,
                                        ),
                                      }
                                    : current,
                                )
                              }
                            >
                              <SyncMediaDigest file={file} clientPath={card.client.path} size="row" />
                              <span>{file.name}</span>
                              {suggestedFile && <em>Suggested</em>}
                              {activeAnchor && <Check size={12} />}
                            </button>
                          );
                        })}
                        {!card.summary.syncMedia.length && <span className="batch-card-error">No raw media to sync</span>}
                        {card.included && canSync(card.summary) && !card.anchorPath && (
                          <span className="batch-card-error">Choose an anchor for this client</span>
                        )}
                        {card.included && confirm.action === 'sync' && !canSync(card.summary) && (
                          <span className="batch-card-error">Needs at least two raw media files</span>
                        )}
                      </div>
                    )}
                    {confirm.action !== 'sync' && !canClean(card.summary) && (
                      <span className="batch-card-status">
                        {card.summary.cleanAudio.length ? 'Raw audio already cleaned' : 'No raw audio to clean'}
                      </span>
                    )}
                  </article>
                );
              })}
            </div>
            {message && <div className="batch-message" role="alert">{message}</div>}
            <footer>
              <button type="button" disabled={busy} onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="batch-confirm-go"
                disabled={busy || confirm.cards.some((card) => card.included && card.scoring) || !confirmReady(confirm.action, confirm.cards)}
                onClick={() => void fire()}
              >
                {busy ? 'Starting…' : 'Confirm all'}
              </button>
            </footer>
          </section>
        </div>
      )}
    </div>
  );
}
