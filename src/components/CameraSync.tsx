import { Link2 } from 'lucide-react';
import { SyncMediaDigest } from './SyncMediaDigest.tsx';
import { contentLabel } from './syncMediaDigest';
import './CameraSync.css';

export type SyncAnchorPreview = {
  path: string;
  kind: string;
  durationNs?: string | null;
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
  running,
  error,
  clientPath,
  anchor,
  onConfirm,
  onCancel,
}: {
  selecting: boolean;
  confirming: boolean;
  running: boolean;
  error: string;
  clientPath: string;
  anchor: SyncAnchorPreview | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!selecting && !confirming && !running && !error) return null;
  const digest = anchor && (anchor.kind === 'video' || anchor.kind === 'audio') ? (
    <SyncMediaDigest file={anchor} clientPath={clientPath} size="banner" />
  ) : null;
  const label = anchor ? contentLabel(anchor.kind, anchor.durationNs) : '';
  return (
    <div className="cs-banner" role="status">
      {running ? (
        <>
          {digest}
          <span>Matching media to {label || 'the selected recording'}…</span>
        </>
      ) : confirming ? (
        <>
          {digest}
          <span>
            Sync to this <strong>{label || 'recording'}</strong>?
          </span>
          <button type="button" className="cs-banner-action" onClick={onConfirm}>
            Sync to this file
          </button>
          <button type="button" className="cs-banner-cancel" onClick={onCancel}>
            Cancel
          </button>
        </>
      ) : error ? (
        <>
          <span className="cs-banner-error">{error}</span>
          <button type="button" className="cs-banner-cancel" onClick={onCancel}>
            Dismiss
          </button>
        </>
      ) : (
        <>
          <span>Select the recording to sync to. Preview a row to check it.</span>
          <button type="button" className="cs-banner-cancel" onClick={onCancel}>
            Cancel
          </button>
        </>
      )}
    </div>
  );
}
