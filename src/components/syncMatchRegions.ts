export type SyncSpan = {
  path: string;
  offset: number;
  duration: number;
};

export type LocalRange = {
  start: number;
  end: number;
};

/** Local seconds on `path` that overlap any other synced clip. */
export function matchedLocalRange(path: string, spans: SyncSpan[]): LocalRange | null {
  const self = spans.find((span) => span.path === path);
  if (!self || !(self.duration > 0)) return null;
  let start = Infinity;
  let end = -Infinity;
  for (const other of spans) {
    if (other.path === path || !(other.duration > 0)) continue;
    const overlapStart = Math.max(self.offset, other.offset);
    const overlapEnd = Math.min(self.offset + self.duration, other.offset + other.duration);
    if (overlapEnd > overlapStart) {
      start = Math.min(start, overlapStart - self.offset);
      end = Math.max(end, overlapEnd - self.offset);
    }
  }
  if (!(end > start) || !Number.isFinite(start) || !Number.isFinite(end)) return null;
  return {
    start: Math.max(0, start),
    end: Math.min(self.duration, end),
  };
}

export function rangeFractions(range: LocalRange | null, duration: number): { start: number; end: number } | null {
  if (!range || !(duration > 0) || !(range.end > range.start)) return null;
  return {
    start: Math.max(0, Math.min(1, range.start / duration)),
    end: Math.max(0, Math.min(1, range.end / duration)),
  };
}
