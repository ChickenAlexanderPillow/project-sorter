import { useCallback, useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
const key = (path: string) => "pepper.localDraftSaved." + path.replace(/\\/g, "/").toLowerCase();
function readLocal(path: string) {
  try { return Number(localStorage.getItem(key(path))) || 0; }
  catch { return 0; }
}
let times = new Map<string, number>();
export function recordDraftSave(path: string, at: number, local: boolean) {
  if (local) {
    try { localStorage.setItem(key(path), String(at)); }
    catch { /* Still show this session's save. */ }
  }
  times = new Map(times).set(key(path), at);
  listeners.forEach(fn => fn());
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
export function useDraftTimes() {
  const current = useSyncExternalStore(subscribe, () => times);
  return useCallback((path: string, saved?: number | null) =>
    Math.max(saved ?? 0, current.get(key(path)) ?? (import.meta.env.DEV ? readLocal(path) : 0)), [current]);
}
