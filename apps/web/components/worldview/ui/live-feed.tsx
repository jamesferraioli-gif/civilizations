"use client";

import { useEffect, useState } from "react";
import { subscribeToEvents } from "../../../lib/events";
import { type Dashboard, cataclysmText, deathsByCauseText, plural } from "../../../lib/world";
import { useWorldQuery } from "../../world/use-world";

/**
 * What has just happened, newest first. It reads the same public totals as the
 * dashboard and shares its connection to the server, so a resolved year appears
 * here within moments and without a reload.
 */
export function LiveFeed({ paused }: { paused: boolean }) {
  const query = useWorldQuery<Dashboard>("dashboard", "/api/world/dashboard");
  const [ended, setEnded] = useState(false);
  useEffect(
    () =>
      subscribeToEvents((event) => {
        if (event.type === "world-ended") setEnded(true);
      }),
    [],
  );

  if (paused) {
    return (
      <p className="text-sm text-stone-400">
        The live feed is paused while you look at the past. Return to live to see it again.
      </p>
    );
  }
  if (query.isPending) {
    return (
      <p role="status" className="text-sm text-stone-400">
        Loading the feed…
      </p>
    );
  }
  if (query.isError)
    return <p className="text-sm text-stone-400">The feed is not available right now.</p>;

  const { history, last_year: last, world } = query.data.data;
  const years = [...history].reverse();
  return (
    <ol aria-label="Live feed" className="space-y-3 text-sm">
      {ended && (
        <li className="rounded border border-amber-800 bg-amber-950/40 p-2 text-amber-100">
          The world has ended. A new one begins.
        </li>
      )}
      <li className="text-stone-400">Year {world.year} is being lived now.</li>
      {years.length === 0 && <li className="text-stone-400">No year has been resolved yet.</li>}
      {years.map((year) => (
        <li key={year.year} className="border-l-2 border-stone-700 pl-3">
          <p className="font-medium">Year {year.year}</p>
          <p className="text-stone-300">
            {plural(year.births, "birth")}, {plural(year.deaths, "death")}.{" "}
            {year.population_end.toLocaleString("en")} living.
          </p>
          {last && last.year === year.year && (
            <>
              {last.cataclysm && <p className="text-amber-200">{cataclysmText(last.cataclysm)}</p>}
              {last.deaths > 0 && (
                <p className="text-stone-400">Deaths: {deathsByCauseText(last.deaths_by_cause)}.</p>
              )}
            </>
          )}
        </li>
      ))}
    </ol>
  );
}
