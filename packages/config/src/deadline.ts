/**
 * The daily deadline. This is the only place it is defined.
 *
 * Every app reads the deadline from here and nothing computes it from local time.
 * The production cron schedule in render.yaml must equal RESOLVE_CRON_UTC; a test checks it.
 */
export const RESOLVE_HOUR_UTC = 0;
export const RESOLVE_MINUTE_UTC = 0;

/** Cron expression for the deadline, in UTC. */
export const RESOLVE_CRON_UTC = `${RESOLVE_MINUTE_UTC} ${RESOLVE_HOUR_UTC} * * *`;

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

/** True during the one UTC minute in which the daily deadline falls. */
export function isDeadlineMinute(now: Date): boolean {
  return now.getUTCHours() === RESOLVE_HOUR_UTC && now.getUTCMinutes() === RESOLVE_MINUTE_UTC;
}
