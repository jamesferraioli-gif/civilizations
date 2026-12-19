"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import type { Region, RegionList } from "../../lib/regions";
import type { Turn } from "../../lib/turn";
import { TURN_KEY, useTurn } from "../turn/use-turn";
import { useYearResolved } from "../world/use-world";

/**
 * The map as a list: every region found so far, with its land, its people, how
 * full it is, what stands there and what has struck it. A living player moves
 * to a bordering region from here.
 *
 * Which regions border which, how full each is and what counts as crowded all
 * come from the server. Nothing about them is worked out here.
 */

export const REGIONS_KEY = ["regions"] as const;

async function fetchRegions(): Promise<RegionList> {
  const response = await fetch("/api/world/regions", { cache: "no-store" });
  if (!response.ok) throw new Error("The map could not be loaded.");
  return (await response.json()) as RegionList;
}

export function useRegions() {
  const client = useQueryClient();
  const query = useQuery<RegionList, Error>({
    queryKey: REGIONS_KEY,
    queryFn: fetchRegions,
    refetchInterval: 60_000,
  });
  useYearResolved(
    useCallback(() => void client.invalidateQueries({ queryKey: REGIONS_KEY }), [client]),
  );
  return query;
}

async function postMigrate(regionId: number): Promise<void> {
  let response: Response;
  try {
    response = await fetch("/api/me/migrate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ region_id: regionId }),
    });
  } catch {
    throw new Error("Could not reach the server. Your choice was not saved.");
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message ?? "That move could not be saved.");
  }
}

const PROJECT_WORDS: Record<string, string> = {
  building: "building",
  complete: "complete",
  decaying: "decaying",
  ruined: "in ruins",
  destroyed: "destroyed",
};

function MigrateControl({ region, turn }: { region: Region; turn: Turn }) {
  const client = useQueryClient();
  const [asking, setAsking] = useState(false);
  const move = useMutation<void, Error, number>({
    mutationFn: postMigrate,
    onSuccess: () => setAsking(false),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: TURN_KEY });
      void client.invalidateQueries({ queryKey: REGIONS_KEY });
    },
  });
  const going =
    turn.action?.action_type === "migrate" && turn.action.target_region_id === region.id;
  if (going) {
    return (
      <p role="status" className="text-sm text-emerald-300">
        You move here when the year ends. Choose another action to stay.
      </p>
    );
  }
  if (turn.resolving) {
    return <p className="text-xs text-stone-400">The year is being resolved.</p>;
  }
  return (
    <div className="space-y-2">
      {!asking ? (
        <button
          type="button"
          onClick={() => setAsking(true)}
          className="rounded-md bg-amber-200 px-3 py-1.5 text-sm font-medium text-stone-900"
        >
          Migrate here
        </button>
      ) : (
        <div
          role="group"
          aria-label={`Move to ${region.name}?`}
          className="space-y-2 rounded-md border border-stone-600 p-3"
        >
          <p className="text-sm text-stone-200">
            Moving takes the whole year: you gather nothing, and you face this region’s risks from
            the moment the year ends.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={move.isPending}
              onClick={() => move.mutate(region.id)}
              className="rounded-md bg-amber-200 px-3 py-1.5 text-sm font-medium text-stone-900 disabled:opacity-50"
            >
              {move.isPending ? "Saving…" : `Move to ${region.name}`}
            </button>
            <button
              type="button"
              onClick={() => setAsking(false)}
              className="rounded-md border border-stone-600 px-3 py-1.5 text-sm"
            >
              Stay
            </button>
          </div>
        </div>
      )}
      {move.isError && (
        <p role="alert" className="text-xs text-red-300">
          {move.error.message}
        </p>
      )}
    </div>
  );
}

export function RegionCard({ region, turn }: { region: Region; turn: Turn | null }) {
  const here = turn?.character.region.id === region.id;
  // Where the player may go is the server's list for their turn, never worked out here.
  const canGo = !!turn?.migrate_targets?.some((target) => target.id === region.id);
  const full = Math.min(region.density_percent, 100);
  return (
    <article
      aria-label={region.name}
      className={`space-y-3 rounded-lg border p-4 ${
        here ? "border-amber-300/70 bg-amber-950/10" : "border-stone-700 bg-stone-900/40"
      }`}
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-lg font-semibold">{region.name}</h3>
          <p className="text-sm text-stone-300">{region.terrain_name}</p>
        </div>
        {here && (
          <span className="rounded-full border border-amber-300 px-2 py-0.5 text-xs font-medium text-amber-200">
            You are here
          </span>
        )}
      </header>

      <div>
        <div className="flex items-baseline justify-between text-sm">
          <span className="text-stone-400">People</span>
          <span className="tabular-nums">
            {region.population.toLocaleString("en")} of {region.capacity.toLocaleString("en")}
          </span>
        </div>
        <div className="mt-1 flex items-baseline justify-between text-sm">
          <span className="text-stone-400">Density</span>
          <span className="tabular-nums">
            {region.density_percent}% of its limit
            {region.crowded && (
              <span className="ml-2 rounded-full border border-red-600 bg-red-950/60 px-2 py-0.5 text-xs font-semibold text-red-200">
                Crowded
              </span>
            )}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label={`${region.name} density`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={full}
          className="mt-1 h-2 overflow-hidden rounded-full bg-stone-800"
        >
          <div
            className={`h-full ${region.crowded ? "bg-red-400" : "bg-stone-300"}`}
            style={{ width: `${full}%` }}
          />
        </div>
      </div>

      <div>
        <p className="text-xs text-stone-400">Projects</p>
        {region.projects.length === 0 ? (
          <p className="text-sm text-stone-300">No projects</p>
        ) : (
          <ul aria-label={`Projects in ${region.name}`} className="flex flex-wrap gap-1.5 text-sm">
            {region.projects.map((project) => (
              <li key={project.id} className="rounded-full border border-stone-600 px-2 py-0.5">
                {project.name}: {PROJECT_WORDS[project.state] ?? project.state}
                {project.state === "building" && `, ${project.progress_percent}%`}
              </li>
            ))}
          </ul>
        )}
      </div>

      {region.recent_disasters.length > 0 && (
        <ul aria-label={`Recent disasters in ${region.name}`} className="space-y-1">
          {region.recent_disasters.map((event) => (
            <li
              key={`${event.type}-${event.year}`}
              className="rounded-md border border-red-900 bg-red-950/30 px-3 py-2 text-sm text-red-100"
            >
              {event.name}, year {event.year}: took about {event.toll_percent}% of the living.
            </li>
          ))}
        </ul>
      )}

      {turn && canGo && <MigrateControl region={region} turn={turn} />}
    </article>
  );
}

export function RegionsView({ list, turn }: { list: RegionList; turn: Turn | null }) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-stone-400">
        Year {list.world.year}. {list.regions.length}{" "}
        {list.regions.length === 1 ? "region" : "regions"} found.{" "}
        {list.hidden_count > 0
          ? `${list.hidden_count} ${list.hidden_count === 1 ? "place is" : "places are"} still unexplored: explorers open them.`
          : "The whole map is known."}
      </p>
      {turn && (turn.migrate_targets?.length ?? 0) === 0 && list.regions.length > 1 && (
        <p className="text-xs text-stone-400">
          You can move only to a region that borders your own.
        </p>
      )}
      {list.regions.map((region) => (
        <RegionCard key={region.id} region={region} turn={turn} />
      ))}
    </div>
  );
}

/** The Regions window. */
export function RegionsScreen() {
  const regions = useRegions();
  const { query: turn } = useTurn();
  if (regions.data) return <RegionsView list={regions.data} turn={turn.data?.turn ?? null} />;
  if (regions.isError) {
    return (
      <div role="alert" className="space-y-2">
        <p className="text-stone-300">{regions.error.message}</p>
        <button type="button" onClick={() => void regions.refetch()} className="text-sm underline">
          Try again
        </button>
      </div>
    );
  }
  return <p className="text-stone-400">Loading…</p>;
}
