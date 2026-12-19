"use client";

import { useEffect, useState } from "react";
import type { ChronicleEntry } from "../../../lib/chronicle";
import { type FollowedEvent, subscribeToEvents, subscribeToFeed } from "../../../lib/events";
import { EntryCard, LineageName } from "../../chronicle/chronicle-screen";
import {
  type Dashboard,
  cataclysmText,
  causeLabel,
  deathsByCauseText,
  plural,
} from "../../../lib/world";
import { useWorldQuery } from "../../world/use-world";

/** The most live entries kept on screen. Older ones are in the chronicle. */
const KEPT = 60;

const followedText = (event: FollowedEvent) =>
  event.type === "death"
    ? ` died in year ${event.year}${event.age === null ? "" : `, aged ${event.age}`}: ${causeLabel(event.cause).toLowerCase()}.`
    : ` lives on in ${event.region_name}, ${plural(event.years, "year")} into this life${
        event.skill ? `, ${event.skill} level ${event.skill_level ?? 1}` : ""
      }.`;

/**
 * The chronicle as it is written, and news of the lineages the reader follows.
 * Entries arrive over the page's one connection to the server. If it drops, the
 * browser reconnects and is sent whatever was written in between, in order.
 */
export function FeedPanel() {
  const [entries, setEntries] = useState<ChronicleEntry[]>([]);
  const [followed, setFollowed] = useState<FollowedEvent[]>([]);
  const [connected, setConnected] = useState(true);
  useEffect(
    () =>
      subscribeToFeed((event) => {
        if (event.type === "connected") setConnected(true);
        else if (event.type === "disconnected") setConnected(false);
        else if (event.type === "chronicle") {
          setEntries((held) =>
            held.some((entry) => entry.id === event.entry.id)
              ? held
              : [event.entry, ...held].slice(0, KEPT),
          );
        } else {
          setFollowed((held) =>
            [
              event.followed,
              // One line a lineage: the latest news replaces the last.
              ...held.filter((item) => item.lineage_id !== event.followed.lineage_id),
            ].slice(0, KEPT),
          );
        }
      }),
    [],
  );

  // Deaths and discoveries of single lives would drown the rest: the chronicle has them all.
  const shown = entries.filter((entry) => entry.kind !== "death" && entry.kind !== "discovery");
  const quiet = entries.length - shown.length;
  if (connected && entries.length === 0 && followed.length === 0) return null;
  return (
    <section aria-label="As it happens" className="mb-4 space-y-3 text-sm">
      {!connected && (
        <p role="status" className="text-amber-200">
          Connection lost. Reconnecting…
        </p>
      )}
      {followed.length > 0 && (
        <div>
          <h3 className="mb-1 font-medium text-stone-300">Lineages you follow</h3>
          <ul aria-label="Lineages you follow" className="space-y-1">
            {followed.map((item) => (
              <li key={item.lineage_id} className="border-l-2 border-amber-700 pl-3">
                <LineageName id={item.lineage_id} name={item.name} linkable />
                {followedText(item)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {entries.length > 0 && (
        <div>
          <h3 className="mb-1 font-medium text-stone-300">Just written in the chronicle</h3>
          {shown.length > 0 && (
            <ul aria-label="Just written in the chronicle" className="space-y-2">
              {shown.map((entry) => (
                <EntryCard key={entry.id} entry={entry} />
              ))}
            </ul>
          )}
          {quiet > 0 && (
            <p className="mt-1 text-stone-400">
              And {plural(quiet, "death or discovery", "deaths and discoveries")}.{" "}
              <a className="underline" href="/world?panel=chronicle&kind=death">
                See them in the chronicle
              </a>
            </p>
          )}
        </div>
      )}
    </section>
  );
}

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
    <>
      <FeedPanel />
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
                {last.cataclysm && (
                  <p className="text-amber-200">{cataclysmText(last.cataclysm)}</p>
                )}
                {last.deaths > 0 && (
                  <p className="text-stone-400">
                    Deaths: {deathsByCauseText(last.deaths_by_cause)}.
                  </p>
                )}
              </>
            )}
          </li>
        ))}
      </ol>
    </>
  );
}
