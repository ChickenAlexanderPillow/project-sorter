import { memo, useMemo } from 'react';
import { downsamplePeaks } from './syncMediaDigest';

export const WaveformBars = memo(function WaveformBars({
  peaks,
  bars,
  height,
  amplitude,
  fraction,
  match,
  playheadId,
  played = '#eee',
  rest = '#777',
  matched = '#f2f2f2',
  unmatched = '#5a5a5a',
}: {
  peaks: number[];
  bars: number;
  height: number;
  amplitude: number;
  fraction?: number;
  match?: { start: number; end: number } | null;
  playheadId?: string;
  played?: string;
  rest?: string;
  matched?: string;
  unmatched?: string;
}) {
  const values = useMemo(() => downsamplePeaks(peaks, bars), [peaks, bars]);
  const mid = height / 2;
  const play = fraction == null ? null : Math.max(0, Math.min(1, fraction));
  const paths = useMemo(() => values.map((value, index) => {
    const amp = Math.max(0.8, amplitude * Math.sqrt(value / 255));
    const at = values.length ? (index + 0.5) / values.length : 0;
    const inMatch = !!match && at >= match.start && at <= match.end;
    const stroke = match
      ? inMatch
        ? matched
        : unmatched
      : play != null && index < values.length * play
        ? played
        : rest;
    return { d: `M${index + 0.5} ${mid - amp}v${amp * 2}`, stroke };
  }), [values, amplitude, match, match ? null : play, played, rest, matched, unmatched, mid]);
  return (
    <svg viewBox={`0 0 ${values.length || 1} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      {match && match.end > match.start && (
        <rect
          x={match.start * (values.length || 1)}
          y={0}
          width={(match.end - match.start) * (values.length || 1)}
          height={height}
          fill="#2c2c2c"
        />
      )}
      {paths.map((bar, index) => (
        <path key={index} d={bar.d} stroke={bar.stroke} strokeWidth=".8" />
      ))}
      {play != null && (
        <path
          data-wave-playhead={playheadId}
          d={`M${play * (values.length || 1)} 0v${height}`}
          stroke="#fff"
        />
      )}
    </svg>
  );
});
