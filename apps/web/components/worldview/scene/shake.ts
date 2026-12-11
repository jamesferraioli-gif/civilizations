/** Regions that are shaking, and until when (in milliseconds of `performance.now`). */
const shaking = new Map<number, number>();
/** One-off moments that have already played, so a reconnect or re-render never repeats one. */
const played = new Set<string>();

export function shakeRegion(regionId: number, forMs: number) {
  shaking.set(regionId, performance.now() + forMs);
}

/** How far to nudge a shaking region right now, in metres. 0 when it is still. */
export function shakeOffset(regionId: number): number {
  const until = shaking.get(regionId);
  if (until === undefined) return 0;
  const left = until - performance.now();
  if (left <= 0) {
    shaking.delete(regionId);
    return 0;
  }
  return Math.sin(left * 0.09) * Math.min(1, left / 1500) * 0.9;
}

/** True the first time it is asked about a moment, false ever after. */
export function firstPlay(key: string): boolean {
  if (played.has(key)) return false;
  played.add(key);
  return true;
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
