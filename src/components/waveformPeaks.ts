import { invoke } from '@tauri-apps/api/core';

const peaksCache = new Map<string, number[]>();
const peaksWait = new Map<string, Promise<number[]>>();
const WAVEFORM_DECODE_LIMIT = 2;
let activeDecodes = 0;
const decodeQueue: Array<() => void> = [];

export function cachedPeaks(path: string): number[] | undefined {
  return peaksCache.get(path);
}

function enqueueDecode<T>(work: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      activeDecodes++;
      work().then(resolve, reject).finally(() => {
        activeDecodes--;
        decodeQueue.shift()?.();
      });
    };
    if (activeDecodes < WAVEFORM_DECODE_LIMIT) start();
    else decodeQueue.push(start);
  });
}

export async function loadWaveformPeaks(clientPath: string, path: string): Promise<number[]> {
  const cached = peaksCache.get(path);
  if (cached) return cached;
  const pending = peaksWait.get(path);
  if (pending) return pending;
  const request = enqueueDecode(() => invoke<number[]>('audio_command', {
    input: { command: 'waveform', clientPath, path },
  }))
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
