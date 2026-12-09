import { nextDeadline } from "./deadline";
import type { AppEnv } from "./env";

export interface RunDecision {
  due: boolean;
  reason: string;
}

export interface RunOptions {
  appEnv: AppEnv;
  yearIntervalMinutes: number | null;
  /** Manual trigger: run regardless of the clock. */
  force?: boolean;
}

/**
 * When a year that began at `yearStartedAt` closes: the first moment after it at
 * which the worker is due to resolve. Actions for that year are accepted until
 * then.
 *
 * Everywhere this is the next 00:00 UTC, except on staging with
 * STAGING_YEAR_INTERVAL_MINUTES set, where it is the next multiple of that
 * interval on the UTC clock, which is what isYearDue below goes by.
 */
export function yearDeadline(
  yearStartedAt: Date,
  options: Pick<RunOptions, "appEnv" | "yearIntervalMinutes">,
): Date {
  if (options.appEnv === "staging" && options.yearIntervalMinutes !== null) {
    const intervalMs = options.yearIntervalMinutes * 60_000;
    return new Date((Math.floor(yearStartedAt.getTime() / intervalMs) + 1) * intervalMs);
  }
  return nextDeadline(yearStartedAt);
}

/**
 * Decides whether a world's current year should be resolved now.
 *
 * The host cron invokes the worker often (every minute on staging, every few
 * minutes in production) and this picks the invocations that count: a year is
 * due once its deadline has passed. Because the test is "has the deadline
 * passed" and not "is it midnight", a worker that was down at midnight resolves
 * the year as soon as it is back, and the year after that is due at the next
 * deadline as usual.
 *
 * Development and test: every invocation is due, so `pnpm worker:run` resolves
 * a year on the spot.
 */
export function isYearDue(now: Date, yearStartedAt: Date, options: RunOptions): RunDecision {
  if (options.force) return { due: true, reason: "forced" };
  if (options.appEnv === "development" || options.appEnv === "test") {
    return { due: true, reason: `${options.appEnv}: every invocation runs` };
  }
  const deadline = yearDeadline(yearStartedAt, options);
  const due = now.getTime() >= deadline.getTime();
  return {
    due,
    reason: due
      ? `deadline ${deadline.toISOString()} has passed`
      : `deadline ${deadline.toISOString()} not reached`,
  };
}
