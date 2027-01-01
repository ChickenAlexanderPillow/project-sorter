import { Link2 } from 'lucide-react';
import './CameraSync.css';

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
  anchorName,
  onConfirm,
  onCancel,
}: {
  selecting: boolean;
  confirming: boolean;
  running: boolean;
  error: string;
  anchorName: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!selecting && !confirming && !running && !error) return null;
  return (
    <div className="cs-banner" role="status">
      {running ? (
        <span>Matching media to {anchorName || 'the selected file'}…</span>
      ) : confirming ? (
        <>
          <span>
            Sync to <strong>{anchorName}</strong>?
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
          <span>Select the file to sync to.</span>
          <button type="button" className="cs-banner-cancel" onClick={onCancel}>
            Cancel
          </button>
        </>
      )}
    </div>
  );
}
