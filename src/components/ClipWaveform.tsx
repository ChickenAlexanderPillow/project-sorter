import { useEffect, useRef, useState } from 'react';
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
  const root = useRef<HTMLDivElement>(null);
  const [peaks, setPeaks] = useState(() => cachedPeaks(path) ?? []);
  useEffect(() => {
    const cached = cachedPeaks(path);
    if (cached) {
      setPeaks(cached);
      return;
    }
    setPeaks([]);
    let active = true;
    const start = () => {
      void loadWaveformPeaks(clientPath, path).then((data) => {
        if (active) setPeaks(data);
      });
    };
    const node = root.current;
    if (!node || !('IntersectionObserver' in window)) {
      start();
      return () => {
        active = false;
      };
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      start();
    }, { rootMargin: '96px' });
    observer.observe(node);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [clientPath, path]);
  return (
    <div ref={root} className={`clip-wave${peaks.length ? '' : ' clip-wave-empty'}`} aria-label={label} title={label}>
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
