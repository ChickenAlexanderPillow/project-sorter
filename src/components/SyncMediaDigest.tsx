import { useEffect, useState } from 'react';
import { FileVideo, Headphones } from 'lucide-react';
import type { ClientAsset } from './clientFileGroups';
import { cachedPeaks, loadWaveformPeaks } from './waveformPeaks';
import { WaveformBars } from './WaveformBars';
import { videoPosters } from './videoPosters';

function WaveThumb({ peaks, tall }: { peaks: number[]; tall: boolean }) {
  return (
    <WaveformBars
      peaks={peaks}
      bars={tall ? 56 : 36}
      height={tall ? 44 : 24}
      amplitude={tall ? 18 : 9}
      rest="#c8c8c8"
      played="#c8c8c8"
    />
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
  const [peaks, setPeaks] = useState(() => cachedPeaks(file.path) ?? []);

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
    void loadWaveformPeaks(clientPath, file.path).then((data) => {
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
        <span className="cs-digest-wave">
          <WaveThumb peaks={peaks} tall={tall} />
        </span>
      ) : (
        <Headphones size={tall ? 16 : 12} aria-hidden="true" />
      )}
    </span>
  );
}
