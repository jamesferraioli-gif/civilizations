"use client";

import { useEffect } from "react";

/** Shown when a page fails while rendering. Nothing a player chose is lost by it. */
export default function PageError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main
      role="alert"
      className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-6 py-16 text-center"
    >
      <p className="text-sm text-stone-500">500</p>
      <h1 className="text-3xl font-semibold tracking-tight">Something went wrong</h1>
      <p className="text-stone-400">
        The page could not be shown. Any action you already saved is still saved. Try again; if it
        keeps happening, come back in a few minutes.
      </p>
      {error.digest && (
        <p className="font-mono text-xs text-stone-600">Reference: {error.digest}</p>
      )}
      <div className="flex flex-wrap justify-center gap-3">
        <button
          type="button"
          onClick={reset}
          className="rounded-md bg-stone-100 px-4 py-2 font-medium text-stone-900"
        >
          Try again
        </button>
        {/* A full page load on purpose: the app itself may be what failed. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className="rounded-md border border-stone-700 px-4 py-2">
          Front page
        </a>
      </div>
    </main>
  );
}
