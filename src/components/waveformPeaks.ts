import { invoke } from '@tauri-apps/api/core';

const peaksCache = new Map<string, number[]>();
const peaksWait = new Map<string, Promise<number[]>>();

export function cachedPeaks(path: string): number[] | undefined {
  return peaksCache.get(path);
}

export async function loadWaveformPeaks(clientPath: string, path: string): Promise<number[]> {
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
