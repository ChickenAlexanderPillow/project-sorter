import { Link2, LoaderCircle } from 'lucide-react';
import { useEffect, useRef } from 'react';
import './CameraSync.css';

export type SyncAnchorPreview = {
  path: string;
  kind: string;
  durationNs?: string | null;
};

export type SyncBrowseState = {
  loading: boolean;
  error: string;
  syncableCount: number;
};

export function CameraSyncButton({
  onClick,
  active = false,
}: {
  onClick: () => void;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      className={`cs-header-button${active ? ' active' : ''}`}
      title="Sync media"
      aria-label="Sync"
      aria-pressed={active}
      onClick={onClick}
    >
      <Link2 size={13} aria-hidden="true" />
      Sync
    </button>
  );
}

export function CameraSyncBanner({
  selecting,
  confirming,
  alreadySynced,
  matching,
  error,
  browse,
  onConfirm,
  onCancel,
  onViewSync,
  onResync,
}: {
  selecting: boolean;
  confirming: boolean;
  alreadySynced: boolean;
  matching: boolean;
  error: string;
  browse?: SyncBrowseState | null;
  onConfirm: () => void;
  onCancel: () => void;
  onViewSync: () => void;
  onResync: () => void;
}) {
  const primary = useRef<HTMLButtonElement>(null);
  const loading = !!browse?.loading;
  const listingError = browse?.error || '';
  const empty = !!browse && !browse.loading && !browse.error && browse.syncableCount === 0;
  const visible = selecting || confirming || alreadySynced || matching || !!error;
  useEffect(() => {
    if (confirming || alreadySynced) primary.current?.focus();
  }, [confirming, alreadySynced]);
  if (!visible) return null;

  let copy = 'Select the recording to sync to. Preview a row to check it.';
  if (matching) copy = 'Matching';
  else if (alreadySynced) copy = 'Already synced';
  else if (confirming) copy = 'Sync to this recording?';
  else if (error) copy = error;
  else if (listingError) copy = 'Media could not be opened.';
  else if (loading) copy = 'Opening media…';
  else if (empty) copy = 'No video or audio to sync.';

  return (
    <div
      className={`cs-banner${error || listingError ? ' cs-banner-alert' : ''}`}
      role={error || listingError ? 'alert' : 'status'}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !matching) {
          event.preventDefault();
          onCancel();
        }
      }}
    >
      {matching || loading ? <LoaderCircle size={13} className="cf-spin" aria-hidden="true" /> : null}
      <span className={`cs-banner-copy${error || listingError ? ' cs-banner-error' : ''}`}>{copy}</span>
      <div className="cs-banner-actions">
        {alreadySynced ? (
          <>
            <button ref={primary} type="button" className="cs-banner-action" onClick={onViewSync}>
              View sync
            </button>
            <button type="button" className="cs-banner-cancel" onClick={onResync}>
              Re-sync
            </button>
            <button type="button" className="cs-banner-cancel" onClick={onCancel}>
              Cancel
            </button>
          </>
        ) : confirming ? (
          <>
            <button ref={primary} type="button" className="cs-banner-action" onClick={onConfirm}>
              Sync to this file
            </button>
            <button type="button" className="cs-banner-cancel" onClick={onCancel}>
              Cancel
            </button>
          </>
        ) : matching ? null : error ? (
          <button type="button" className="cs-banner-cancel" onClick={onCancel}>
            Dismiss
          </button>
        ) : (
          <button type="button" className="cs-banner-cancel" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}
