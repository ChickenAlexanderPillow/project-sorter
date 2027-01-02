import { useEffect, useState } from 'react';
import { cachedPeaks, loadWaveformPeaks } from './waveformPeaks';
import { WaveformBars } from './WaveformBars';
import './ClipWaveform.css';

export function ClipWaveform({
  clientPath,
  path,
  fraction,
  match,
  label = 'Audio waveform',
}: {
  clientPath: string;
  path: string;
  fraction?: number;
  match?: { start: number; end: number } | null;
  label?: string;
}) {
  const [peaks, setPeaks] = useState(() => cachedPeaks(path) ?? []);
  useEffect(() => {
    let active = true;
    void loadWaveformPeaks(clientPath, path).then((data) => {
      if (active) setPeaks(data);
    });
    return () => {
      active = false;
    };
  }, [clientPath, path]);
  return (
    <div className={`clip-wave${peaks.length ? '' : ' clip-wave-empty'}`} aria-label={label} title={label}>
      {peaks.length > 0 && (
        <WaveformBars
          peaks={peaks}
          bars={96}
          height={28}
          amplitude={11}
          fraction={fraction}
          match={match}
        />
      )}
    </div>
  );
}
