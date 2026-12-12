import * as Sentry from "@sentry/nextjs";
import { loadWebEnv } from "@civ/config";

// Runs once when the web server starts. With SENTRY_DSN set, errors thrown while
// rendering a page or answering a request go to the web project in Sentry,
// tagged with the commit being served. Without it, nothing is sent.
export function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const env = loadWebEnv();
  if (!env.sentryDsn) return;
  Sentry.init({
    dsn: env.sentryDsn,
    release: env.gitCommit,
    environment: env.appEnv,
    tracesSampleRate: 0,
    initialScope: { tags: { service: "web" } },
  });
}

export const onRequestError = Sentry.captureRequestError;
