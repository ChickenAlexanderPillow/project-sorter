/** A stream in a synced MOV starts after its inserted leading silence. */
export function audioPosition(time: number, previousDelay: number, nextDelay: number) {
  return Math.max(0, time + (nextDelay - previousDelay) / 48000);
}
