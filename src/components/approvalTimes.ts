import { useSyncExternalStore } from "react";

// Share already verified decisions between views without issuing extra approval checks.
let times = new Map<string, number>();
const listeners = new Set<() => void>();
function subscribe(callback: () => void) {
  listeners.add(callback);
  return () => { listeners.delete(callback); };
}
export function recordApproval(key: string, at: number) {
  if ((times.get(key) ?? 0) === (at || 0)) return;
  times = new Map(times);
  if (at) times.set(key, at);
  else times.delete(key);
  listeners.forEach(fn => fn());
}
export const useApprovalTimes = () => useSyncExternalStore(subscribe, () => times);
