/**
 * The daily deadline. This is the only place it is defined.
 *
 * Every app reads the deadline from here and nothing computes it from local time.
 * The production worker's cron schedule in render.yaml must fire at this minute; a test checks it.
 */
export const RESOLVE_HOUR_UTC = 0;
export const RESOLVE_MINUTE_UTC = 0;

/** Cron expression for the deadline, in UTC. */
export const RESOLVE_CRON_UTC = `${RESOLVE_MINUTE_UTC} ${RESOLVE_HOUR_UTC} * * *`;

/**
 * How often the production host invokes the worker, in UTC. Most invocations do
 * nothing: the worker resolves a year only once its deadline has passed. Firing
 * every few minutes, not once a day, is what lets a worker that was down at the
 * deadline catch up as soon as it is back.
 */
export const WORKER_CRON_INTERVAL_MINUTES = 5;
export const WORKER_CRON_UTC = `*/${WORKER_CRON_INTERVAL_MINUTES} * * * *`;

/** The next deadline strictly after `now`. */
export function nextDeadline(now: Date): Date {
  const deadline = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      RESOLVE_HOUR_UTC,
      RESOLVE_MINUTE_UTC,
      0,
      0,
    ),
  );
  if (deadline.getTime() <= now.getTime()) {
    deadline.setUTCDate(deadline.getUTCDate() + 1);
  }
  return deadline;
}
