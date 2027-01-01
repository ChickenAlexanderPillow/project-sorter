import { useId, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { CircleAlert, FolderOpen, LoaderCircle, RefreshCw, X } from 'lucide-react';
import './CameraSync.css';

type Warning = { track: string; reference: string; samples: number; estimated_samples: number };
type Pair = {
  camera: string;
  recorder: string;
  reference_track: string;
  time_offset: number;
  sample_offset: number;
  sample_rate: number;
  standard_score: number;
  confidence: string;
  suggested_by_timestamp: boolean;
};
type Rejection = { camera: string; recorder: string; standard_score: number | null; reason: string };
type Take = { name: string; reference_track: string; onset_seconds: number; cameras: string[]; recorders: string[] };
type Report = {
  otio_path: string | null;
  edit_folder: string;
  pairs: Pair[];
  rejected: Rejection[];
  warnings: Warning[];
  takes: Take[];
  unpaired_cameras: string[];
  unpaired_recorders: string[];
};

const nameOf = (path: string) => path.split(/[\\/]/).pop() || path;

export function CameraSyncPanel({
  projectRoot,
  clientPath,
  onClose,
  onSynced,
}: {
  projectRoot: string;
  clientPath: string;
  onClose: () => void;
  onSynced: () => void;
}) {
  const headingId = useId();
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  async function run() {
    setBusy(true);
    setError('');
    try {
      const next = await invoke<Report>('sync_camera_recordings', { projectRoot, clientPath });
      setReport(next);
      onSynced();
    } catch (reason) {
      setReport(null);
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  }

  async function reveal(path: string) {
    try {
      await invoke('open_file_location', { path });
    } catch (reason) {
      setError(String(reason));
    }
  }

  return (
    <section className="cs-panel" aria-labelledby={headingId} aria-busy={busy}>
      <header className="cs-header">
        <h3 id={headingId}>Camera sync</h3>
        <div className="cs-header-actions">
          <button type="button" className="cs-icon" aria-label="Close camera sync" onClick={onClose}>
            <X size={14} />
          </button>
          <button
            type="button"
            className="cs-run"
            disabled={busy}
            onClick={() => {
              setAttempt(value => value + 1);
              void run();
            }}
          >
            {busy ? <LoaderCircle size={14} className="cf-spin" /> : <RefreshCw size={14} />}
            {report || error || attempt ? 'Sync again' : 'Sync cameras'}
          </button>
        </div>
      </header>
      <div className="cs-body">
        {busy ? (
          <div className="cs-state" role="status">
            <LoaderCircle className="cf-spin" size={18} />
            <span>Matching camera audio to the recorder…</span>
          </div>
        ) : error ? (
          <p className="cs-error" role="alert">
            <CircleAlert size={15} />
            {error}
          </p>
        ) : !report ? (
          <div className="cs-empty">
            <p>Timestamp overlap suggests camera and recorder pairs. Waveform matching then confirms or rejects each pair, trims to the recorder onset, and writes an OTIO cut into the edit folder.</p>
            <button type="button" className="cs-run" onClick={() => void run()}>
              Sync cameras
            </button>
          </div>
        ) : (
          <>
            <div className={`cs-result ${report.warnings.length || report.rejected.length ? 'attention' : 'healthy'}`}>
              <strong>
                {report.pairs.length
                  ? `${report.pairs.length} camera ${report.pairs.length === 1 ? 'pair' : 'pairs'} confirmed`
                  : 'No camera pairs confirmed'}
              </strong>
              <p>
                {report.otio_path
                  ? 'Import the OTIO file into the copied Premiere template. The .prproj was left unchanged.'
                  : 'No OTIO file was written because waveform matching rejected every pair.'}
              </p>
            </div>
            {report.otio_path && (
              <div className="cs-otio">
                <span title={report.otio_path}>{nameOf(report.otio_path)}</span>
                <button type="button" className="cs-icon" aria-label="Open OTIO location" onClick={() => void reveal(report.otio_path!)}>
                  <FolderOpen size={14} />
                </button>
              </div>
            )}
            {report.warnings.map((warning, index) => (
              <div className="cs-warn" key={index}>
                Low confidence · {nameOf(warning.track)} against {nameOf(warning.reference)} · {warning.samples} samples
                ({(warning.samples / 48).toFixed(2)} ms), estimate {warning.estimated_samples}. Check alignment.
              </div>
            ))}
            {report.takes.map(take => (
              <article className="cs-take" key={take.name}>
                <h4>{take.name}</h4>
                <p>
                  Reference {nameOf(take.reference_track)} · onset {take.onset_seconds.toFixed(2)} s
                </p>
              </article>
            ))}
            {report.pairs.map(pair => (
              <div className="cs-pair" key={pair.camera + pair.recorder}>
                <strong>
                  {nameOf(pair.camera)} → {nameOf(pair.reference_track)}
                </strong>
                <span>
                  {pair.time_offset.toFixed(3)} s · {pair.sample_offset} samples · score {pair.standard_score.toFixed(2)}
                  {pair.confidence === 'low' ? ' · check alignment' : ''}
                </span>
              </div>
            ))}
            {report.rejected.map(item => (
              <div className="cs-reject" key={item.camera + item.recorder}>
                Rejected {nameOf(item.camera)} against {nameOf(item.recorder)}
                {item.standard_score != null ? ` · score ${item.standard_score.toFixed(2)}` : ''}
                <small>{item.reason}</small>
              </div>
            ))}
            {!!report.unpaired_cameras.length && (
              <p className="cs-unpaired">Unpaired cameras: {report.unpaired_cameras.map(nameOf).join(', ')}</p>
            )}
          </>
        )}
      </div>
    </section>
  );
}

export function CameraSyncButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="cs-header-button" title="Sync cameras to recorder" aria-label="Sync cameras to recorder" onClick={onClick}>
      Sync cameras
    </button>
  );
}
