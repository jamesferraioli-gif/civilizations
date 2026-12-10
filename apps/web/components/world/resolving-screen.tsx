"use client";

import Link from "next/link";
import { useEffect } from "react";
import type { Dashboard } from "../../lib/world";
import { QueryProvider } from "../query-provider";
import { useWorldQuery } from "./use-world";

const go = (path: string) => window.location.assign(path);

/** Only a path on this site is accepted as somewhere to go next. */
export function safeNext(next: string | null | undefined): string | null {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return null;
  return next;
}

/**
 * The holding screen between the deadline and the new year. It watches for the
 * year to finish resolving, then offers the way on, or takes it when the page
 * was opened with somewhere to return to.
 */
export function ResolvingScreen({
  next,
  navigate = go,
}: {
  next?: string | null;
  navigate?: (path: string) => void;
}) {
  return (
    <QueryProvider>
      <ResolvingView next={safeNext(next)} navigate={navigate} />
    </QueryProvider>
  );
}

function ResolvingView({
  next,
  navigate,
}: {
  next: string | null;
  navigate: (path: string) => void;
}) {
  const query = useWorldQuery<Dashboard>("dashboard", "/api/world/dashboard");
  const world = query.data?.data;
  const done = world ? !world.resolving : false;

  useEffect(() => {
    if (done && next) navigate(next);
  }, [done, next, navigate]);

  if (world && done) {
    return (
      <div className="space-y-4 text-center">
        <h1 className="text-3xl font-semibold tracking-tight">Year {world.world.year} has begun</h1>
        <p className="text-stone-400">Last year&rsquo;s results are in.</p>
        <div className="flex flex-wrap justify-center gap-3">
          <Link
            href="/home"
            className="rounded-md bg-stone-100 px-4 py-2 font-medium text-stone-900"
          >
            Go to your turn
          </Link>
          <Link href="/dashboard" className="rounded-md border border-stone-700 px-4 py-2">
            See the world
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div role="status" className="space-y-4 text-center">
      <p
        aria-hidden="true"
        className="mx-auto h-10 w-10 animate-spin rounded-full border-2 border-stone-700 border-t-stone-200"
      />
      <h1 className="text-3xl font-semibold tracking-tight">
        {world ? `Year ${world.world.year} is resolving` : "The year is resolving"}
      </h1>
      <p className="mx-auto max-w-md text-stone-400">
        The deadline has passed and choices are closed. Births, deaths and gold are being worked out
        for everyone at once. This usually takes less than a minute, and this page moves on by
        itself.
      </p>
      {query.isError && <p className="text-sm text-amber-300">Still trying to reach the server…</p>}
    </div>
  );
}
