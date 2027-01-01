/** Content-derived identity for Sync. Filenames are locators, not the glance label. */

export function formatDurationNs(ns?: string | null): string | null {
  if (!ns || !/^\d{1,19}$/.test(ns)) return null;
  const seconds = Number(BigInt(ns) / 1_000_000_000n);
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.floor(seconds % 60);
  return `${minutes}:${rest.toString().padStart(2, '0')}`;
}

export function contentLabel(kind: string, durationNs?: string | null): string {
  const kindLabel = kind === 'audio' ? 'Audio' : kind === 'video' ? 'Video' : 'Media';
  const duration = formatDurationNs(durationNs);
  return duration ? `${kindLabel} · ${duration}` : kindLabel;
}

export function downsamplePeaks(peaks: number[], count: number): number[] {
  if (!peaks.length || count <= 0) return [];
  if (peaks.length <= count) return peaks.slice();
  const next: number[] = [];
  for (let i = 0; i < count; i++) {
    const start = Math.floor((i * peaks.length) / count);
    const end = Math.max(start + 1, Math.floor(((i + 1) * peaks.length) / count));
    let peak = 0;
    for (let j = start; j < end; j++) peak = Math.max(peak, peaks[j] ?? 0);
    next.push(peak);
  }
  return next;
}

export function durationNsFromMetadata(metadata?: { duration_ns?: string | null } | null): string | null {
  const ns = metadata?.duration_ns;
  return ns && /^\d{1,19}$/.test(ns) ? ns : null;
}
