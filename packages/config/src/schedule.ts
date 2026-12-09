import { isDeadlineMinute, nextDeadline } from "./deadline";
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
 * Decides whether an invocation of the worker should do work.
 *
 * Production: the host cron fires once a day at the deadline, so every invocation runs.
 * A late start still runs, which matters more than refusing a run that is a minute off.
 *
 * Staging: the host cron fires every minute and this function picks the minutes that count.
 * With STAGING_YEAR_INTERVAL_MINUTES=10 it runs on every tenth minute of the UTC clock.
 * Without it, it runs only in the deadline minute, like production.
 *
 * Development and test: every invocation runs, so `pnpm worker:run` just works.
 */
export function decideRun(now: Date, options: RunOptions): RunDecision {
  if (options.force) return { due: true, reason: "forced" };

  if (options.appEnv !== "staging") {
    return { due: true, reason: `${options.appEnv}: every invocation runs` };
  }

  if (options.yearIntervalMinutes !== null) {
    const epochMinutes = Math.floor(now.getTime() / 60_000);
    const due = epochMinutes % options.yearIntervalMinutes === 0;
    return {
      due,
      reason: `staging interval of ${options.yearIntervalMinutes} minutes: ${due ? "on" : "off"} the interval`,
    };
  }

  const due = isDeadlineMinute(now);
  return { due, reason: `staging daily deadline: ${due ? "in" : "outside"} the deadline minute` };
}

/**
 * When a year that began at `yearStartedAt` closes: the first moment after it at
 * which the worker is due to resolve. Actions for that year are accepted until
 * then.
 *
 * Everywhere this is the next 00:00 UTC, except on staging with
 * STAGING_YEAR_INTERVAL_MINUTES set, where it is the next multiple of that
 * interval on the UTC clock, matching decideRun above.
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
