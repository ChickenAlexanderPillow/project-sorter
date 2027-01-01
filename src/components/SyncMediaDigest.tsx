import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { FileVideo, Headphones } from 'lucide-react';
import type { ClientAsset } from './clientFileGroups';
import { downsamplePeaks } from './syncMediaDigest';
import { videoPosters } from './videoPosters';

const peaksCache = new Map<string, number[]>();
const peaksWait = new Map<string, Promise<number[]>>();

async function loadPeaks(clientPath: string, path: string): Promise<number[]> {
  const cached = peaksCache.get(path);
  if (cached) return cached;
  const pending = peaksWait.get(path);
  if (pending) return pending;
  const request = invoke<number[]>('audio_command', {
    input: { command: 'waveform', clientPath, path },
  })
    .then((data) => {
      const peaks = Array.isArray(data) ? data : [];
      peaksCache.set(path, peaks);
      peaksWait.delete(path);
      return peaks;
    })
    .catch(() => {
      peaksWait.delete(path);
      return [] as number[];
    });
  peaksWait.set(path, request);
  return request;
}

function WaveThumb({ peaks, tall }: { peaks: number[]; tall: boolean }) {
  const bars = downsamplePeaks(peaks, tall ? 48 : 28);
  const height = tall ? 36 : 18;
  const mid = height / 2;
  return (
    <svg className="cs-digest-wave" viewBox={`0 0 ${bars.length || 1} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      {bars.map((value, index) => {
        const amp = Math.max(0.8, (tall ? 16 : 7) * Math.sqrt(value / 255));
        return <path key={index} d={`M${index + 0.5} ${mid - amp}v${amp * 2}`} stroke="#c8c8c8" strokeWidth=".8" />;
      })}
    </svg>
  );
}

export function SyncMediaDigest({
  file,
  clientPath,
  size = 'row',
}: {
  file: Pick<ClientAsset, 'path' | 'kind'>;
  clientPath: string;
  size?: 'row' | 'banner';
}) {
  const tall = size === 'banner';
  const [poster, setPoster] = useState(() => (file.kind === 'video' ? videoPosters.get(file.path) : undefined));
  const [peaks, setPeaks] = useState(() => peaksCache.get(file.path) ?? []);

  useEffect(() => {
    if (file.kind !== 'video') return;
    const owner = Symbol(file.path);
    videoPosters.setCandidates(owner, [file.path]);
    const sync = () => setPoster(videoPosters.get(file.path));
    sync();
    const stop = videoPosters.subscribe(sync);
    return () => {
      stop();
      videoPosters.release(owner);
    };
  }, [file.kind, file.path]);

  useEffect(() => {
    if (file.kind !== 'audio') return;
    let active = true;
    void loadPeaks(clientPath, file.path).then((data) => {
      if (active) setPeaks(data);
    });
    return () => {
      active = false;
    };
  }, [clientPath, file.kind, file.path]);

  const label = file.kind === 'audio' ? 'Audio waveform' : 'Video frame';
  return (
    <span className={`cs-digest cs-digest-${size}`} aria-label={label} title={label}>
      {file.kind === 'video' ? (
        poster ? (
          <img src={poster} alt="" />
        ) : (
          <FileVideo size={tall ? 16 : 12} aria-hidden="true" />
        )
      ) : peaks.length ? (
        <WaveThumb peaks={peaks} tall={tall} />
      ) : (
        <Headphones size={tall ? 16 : 12} aria-hidden="true" />
      )}
    </span>
  );
}
