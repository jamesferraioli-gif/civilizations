import { timingSafeEqual } from "node:crypto";

/** True only when an ops token is set and `given` is exactly it. */
export function opsTokenMatches(expected: string | null, given: string | null): boolean {
  if (!expected || !given || given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
