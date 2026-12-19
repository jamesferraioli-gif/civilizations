"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  RANKINGS,
  type RankingKind,
  SEARCH_MIN_LENGTH,
  type SearchResults,
  type WorldScene,
  getPublic,
} from "../../../lib/worldview";
import { layoutRegions } from "../layout";
import { TIERS, type Tier } from "../quality";
import { useView } from "../store";
import { useRanking } from "../use-scene";
import { ZOOM } from "../zoom";

const SEARCH_DELAY_MS = 250;

/** Flies to a region, close enough to see its people. */
export function flyToRegion(
  scene: WorldScene,
  regionId: number | null,
  distance: number = ZOOM.personWithin * 1.6,
) {
  const home = layoutRegions(scene.regions).find((p) => p.region.id === regionId);
  if (home) useView.getState().fly(home.x, home.z, distance);
}

/**
 * Finds a lineage by name, then flies to where it stands and opens its card.
 * Waits for a pause in typing, and drops any answer a newer question has replaced.
 */
export function SearchBox({ scene }: { scene: WorldScene }) {
  const [text, setText] = useState("");
  const [asked, setAsked] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setAsked(text.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const query = useQuery<SearchResults>({
    queryKey: ["search", asked],
    // The signal cancels the request when a newer one replaces it.
    queryFn: ({ signal }) =>
      getPublic<SearchResults>(`/api/search?q=${encodeURIComponent(asked)}`, signal),
    enabled: asked.length >= SEARCH_MIN_LENGTH,
    staleTime: 30_000,
    retry: false,
  });
  const ready = asked.length >= SEARCH_MIN_LENGTH;
  const results = ready ? (query.data?.results ?? []) : [];

  return (
    <div className="relative">
      <label className="sr-only" htmlFor="world-search">
        Find a lineage, a project or a monument
      </label>
      <input
        id="world-search"
        type="search"
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder="Find a lineage, project or monument"
        maxLength={40}
        autoComplete="off"
        className="w-full rounded-md border border-stone-700 bg-stone-950/90 px-3 py-2 text-sm"
      />
      {ready && (
        <ul
          aria-label="Search results"
          className="absolute z-20 mt-1 w-full rounded-md border border-stone-700 bg-stone-950 text-sm shadow-lg"
        >
          {query.isPending && <li className="px-3 py-2 text-stone-400">Searching…</li>}
          {query.isError && (
            <li role="alert" className="px-3 py-2 text-stone-400">
              {query.error.message}
            </li>
          )}
          {query.isSuccess && results.length === 0 && (
            <li className="px-3 py-2 text-stone-400">Nothing by that name.</li>
          )}
          {results.map((hit) => (
            <li key={`${hit.kind}-${hit.id}`}>
              {hit.kind === "lineage" ? (
                <button
                  type="button"
                  className="block w-full px-3 py-2 text-left hover:bg-stone-800"
                  onClick={() => {
                    flyToRegion(scene, hit.region_id);
                    useView.getState().select({ kind: "lineage", id: hit.id });
                    setText("");
                    setAsked("");
                  }}
                >
                  {hit.name}
                  {hit.region_id === null && <span className="text-stone-500"> · not living</span>}
                </button>
              ) : (
                // A project opens the Projects window; a monument opens in the chronicle.
                <a className="block px-3 py-2 hover:bg-stone-800" href={hit.link}>
                  {hit.name}
                  <span className="text-stone-500">
                    {" "}
                    · {hit.kind}
                    {hit.region_name ? ` in ${hit.region_name}` : ""}
                  </span>
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The rankings, as filters on the world itself: pick one and the lineages it
 * names are lit where they stand, with everyone else dimmed.
 */
export function FilterBar({ scene }: { scene: WorldScene }) {
  const filter = useView((state) => state.filter);
  const setFilter = useView((state) => state.setFilter);
  const [kind, setKind] = useState<RankingKind | null>(filter?.kind ?? null);
  const ranking = useRanking(kind);

  useEffect(() => {
    if (kind === null) {
      setFilter(null);
      return;
    }
    if (!ranking.data || ranking.data.kind !== kind) return;
    setFilter({ kind, lineageIds: ranking.data.entries.map((entry) => entry.lineage_id) });
    const first = ranking.data.entries.find((entry) => entry.region_id !== null);
    if (first) flyToRegion(scene, first.region_id, ZOOM.settlementWithin * 0.8);
    // Flying there is a reaction to choosing, not to the world reloading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, ranking.data, setFilter]);

  return (
    <div>
      <div role="group" aria-label="Highlight" className="flex flex-wrap gap-1.5">
        {RANKINGS.map(([id, name]) => (
          <button
            key={id}
            type="button"
            aria-pressed={kind === id}
            onClick={() => setKind(kind === id ? null : id)}
            className={`rounded-full border px-3 py-1 text-xs ${
              kind === id
                ? "border-amber-400 bg-amber-400 text-stone-950"
                : "border-stone-700 bg-stone-950/90 text-stone-200 hover:border-stone-400"
            }`}
          >
            {name}
          </button>
        ))}
        {kind !== null && (
          <button
            type="button"
            onClick={() => setKind(null)}
            className="rounded-full border border-stone-700 bg-stone-950/90 px-3 py-1 text-xs"
          >
            Clear
          </button>
        )}
      </div>
      {kind !== null && ranking.data && (
        <ol
          aria-label="Highlighted lineages"
          className="mt-2 rounded-md bg-stone-950/90 p-2 text-xs"
        >
          {ranking.data.entries.length === 0 && (
            <li className="text-stone-400">Nobody is living.</li>
          )}
          {ranking.data.entries.map((entry) => (
            <li key={entry.lineage_id}>
              <button
                type="button"
                className="underline-offset-4 hover:underline"
                onClick={() => {
                  flyToRegion(scene, entry.region_id);
                  useView.getState().select({ kind: "lineage", id: entry.lineage_id });
                }}
              >
                {entry.lineage_name}
              </button>
              <span className="text-stone-400"> · {entry.value.toLocaleString("en")}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Which detail tier is in use, changeable by hand. */
export function QualityMenu() {
  const tier = useView((state) => state.tier);
  const setTier = useView((state) => state.setTier);
  return (
    <label className="flex items-center gap-2 text-xs text-stone-300">
      Detail
      <select
        value={tier}
        onChange={(event) => setTier(event.target.value as Tier)}
        className="rounded border border-stone-700 bg-stone-950 px-2 py-1"
      >
        {TIERS.map((name) => (
          <option key={name} value={name}>
            {name.charAt(0).toUpperCase() + name.slice(1)}
          </option>
        ))}
      </select>
    </label>
  );
}
