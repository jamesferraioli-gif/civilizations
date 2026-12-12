import * as Sentry from "@sentry/node";

/** What the worker tells monitoring after each year it tries. */
export type YearReport =
  | { status: "finished"; world: number; year: number }
  | { status: "failed"; world: number | null; year: number | null; error: string };

export interface Monitoring {
  /** Must not throw: monitoring trouble never stops a year being resolved. */
  report: (report: YearReport) => Promise<void>;
  /** Sends anything still queued. Call before the process exits. */
  flush: () => Promise<void>;
}

const HEARTBEAT_TIMEOUT_MS = 10_000;

/**
 * Error tracking and the heartbeat for the worker.
 *
 * The heartbeat is the alarm that matters: a dead worker throws nothing, so an
 * error tracker never hears of it. Instead the worker pings a URL each time a
 * year finishes, and the monitor (Better Stack) alerts when a day passes
 * without one. A year that fails pings `<url>/fail`, which alerts at once.
 */
export function startMonitoring(options: {
  sentryDsn: string | null;
  heartbeatUrl: string | null;
  release: string;
  environment: string;
  log: (entry: Record<string, unknown>) => void;
  fetch?: typeof fetch;
}): Monitoring {
  const send = options.fetch ?? fetch;
  if (options.sentryDsn) {
    Sentry.init({
      dsn: options.sentryDsn,
      release: options.release,
      environment: options.environment,
      tracesSampleRate: 0,
      initialScope: { tags: { service: "worker" } },
    });
  }

  async function ping(suffix: "" | "/fail") {
    if (!options.heartbeatUrl) return;
    try {
      const response = await send(`${options.heartbeatUrl}${suffix}`, {
        method: "POST",
        signal: AbortSignal.timeout(HEARTBEAT_TIMEOUT_MS),
      });
      if (!response.ok) {
        options.log({ event: "worker.heartbeat_failed", status: response.status });
      }
    } catch (error) {
      options.log({
        event: "worker.heartbeat_failed",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    async report(report) {
      if (report.status === "finished") {
        await ping("");
        return;
      }
      if (options.sentryDsn) {
        Sentry.captureException(new Error(`Year failed to resolve: ${report.error}`), {
          tags: { world: String(report.world ?? "none"), year: String(report.year ?? "none") },
        });
      }
      await ping("/fail");
    },
    async flush() {
      if (options.sentryDsn) await Sentry.flush(5000);
    },
  };
}

/** A deliberate error, for checking that Sentry receives the worker's errors. */
export function sendTestError(): void {
  Sentry.captureException(new Error("Sentry test error from the worker (SENTRY_TEST=1)"));
}
