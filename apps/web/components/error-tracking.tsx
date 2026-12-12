"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

/**
 * Starts error tracking in the browser. The address comes from the server at
 * request time, so the same build works on staging and production.
 */
export function ErrorTracking({
  dsn,
  release,
  environment,
}: {
  dsn: string | null;
  release: string;
  environment: string;
}) {
  useEffect(() => {
    if (!dsn || Sentry.getClient()) return;
    Sentry.init({
      dsn,
      release,
      environment,
      tracesSampleRate: 0,
      initialScope: { tags: { service: "web-browser" } },
    });
  }, [dsn, release, environment]);
  return null;
}
