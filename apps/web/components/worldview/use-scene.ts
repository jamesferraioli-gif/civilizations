"use client";

import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { subscribeToEvents } from "../../lib/events";
import {
  type Burial,
  type Figure,
  type LineageCardData,
  type Ranking,
  type RankingKind,
  type WorldScene,
  type WorldViewError,
  getPublic,
} from "../../lib/worldview";
import { previewEffect } from "./effects/registry";
import { useReplay } from "./store";

/** How many years either side of the one shown are fetched ahead of time. */
export const PREFETCH_YEARS = 5;

const worldParam = (worldId: number | null, first = true) =>
  worldId === null ? "" : `${first ? "?" : "&"}world=${worldId}`;

export const sceneKey = (worldId: number | null) => ["world-scene", worldId, "live"] as const;
export const snapshotKey = (worldId: number | null, year: number) =>
  ["world-scene", worldId, year] as const;

const loadLive = (worldId: number | null, signal?: AbortSignal) =>
  getPublic<WorldScene>(`/api/regions${worldParam(worldId)}`, signal);
const loadYear = (worldId: number | null, year: number, signal?: AbortSignal) =>
  getPublic<WorldScene>(`/api/world/year/${year}${worldParam(worldId)}`, signal);

const retry = (failures: number, error: WorldViewError) =>
  (error.status === 0 || error.status >= 500) && failures < 2;

export interface SceneSource {
  /** The world to draw: live, or as it stood in the year being replayed. */
  scene: WorldScene | undefined;
  /** The live world, whatever year is shown. Gives the timeline its end. */
  current: WorldScene | undefined;
  replaying: boolean;
  /** True while a different year is on its way. The scene keeps showing the last one. */
  loading: boolean;
  error: WorldViewError | null;
  retry: () => void;
}

/**
 * The one place the scene gets its world from. Live, it reloads whenever the
 * server announces a resolved year. In replay it shows the chosen year and
 * ignores live announcements entirely, so a replayed year never shows anything
 * from another.
 *
 * `worldId` is null for the world being played now, or the id of an ended one.
 */
export function useScene(worldId: number | null, debugEffect: string | null = null): SceneSource {
  const client = useQueryClient();
  const mode = useReplay((state) => state.mode);
  const year = useReplay((state) => state.year);
  const replaying = mode === "replay" && year !== null;

  const live = useQuery<WorldScene, WorldViewError>({
    queryKey: sceneKey(worldId),
    queryFn: ({ signal }) => loadLive(worldId, signal),
    retry,
  });

  const past = useQuery<WorldScene, WorldViewError>({
    queryKey: snapshotKey(worldId, year ?? 0),
    queryFn: ({ signal }) => loadYear(worldId, year!, signal),
    enabled: replaying,
    // A year that has been resolved never changes.
    staleTime: Infinity,
    placeholderData: keepPreviousData,
    retry,
  });

  // Live announcements reload the live world only. A replay is left alone.
  useEffect(
    () =>
      subscribeToEvents(() => {
        void client.invalidateQueries({ queryKey: sceneKey(worldId) });
      }),
    [client, worldId],
  );

  // Fetch the years either side ahead of time, so stepping and playing are instant.
  const lastYear = live.data ? timelineEnd(live.data) : null;
  useEffect(() => {
    if (!replaying || lastYear === null) return;
    for (let offset = -PREFETCH_YEARS; offset <= PREFETCH_YEARS; offset += 1) {
      const near = year! + offset;
      if (offset === 0 || near < 1 || near > lastYear) continue;
      void client.prefetchQuery({
        queryKey: snapshotKey(worldId, near),
        queryFn: ({ signal }) => loadYear(worldId, near, signal),
        staleTime: Infinity,
      });
    }
  }, [client, worldId, replaying, year, lastYear]);

  const shown = replaying ? past.data : live.data;
  const scene = useMemo(() => {
    if (!shown || !debugEffect) return shown;
    const preview = previewEffect(debugEffect, shown);
    return preview ? { ...shown, ...preview } : shown;
  }, [shown, debugEffect]);

  const active = replaying ? past : live;
  return {
    scene,
    current: live.data,
    replaying,
    loading: replaying && (past.isFetching || past.data?.year !== year),
    error: active.error,
    retry: () => void active.refetch(),
  };
}

/** The last year the timeline can show. */
export function timelineEnd(current: WorldScene): number {
  return current.world.status === "active"
    ? current.world.current_year
    : Math.max(1, current.world.last_resolved_year);
}

/** Who stands in a region. With a year, who stood there then. */
/**
 * Who stands in a region. `include` names a lineage that must be among them if
 * it lives there, for a region with more people than one answer carries.
 */
export function useFigures(
  regionId: number | null,
  year: number | null,
  enabled = true,
  include: number | null = null,
) {
  return useQuery<Figure[], WorldViewError>({
    queryKey: ["figures", regionId, year, include],
    queryFn: async ({ signal }) => {
      const query = new URLSearchParams();
      if (year !== null) query.set("year", String(year));
      if (include !== null) query.set("include", String(include));
      const text = query.toString();
      return (
        await getPublic<{ figures: Figure[] }>(
          `/api/regions/${regionId}/figures${text ? `?${text}` : ""}`,
          signal,
        )
      ).figures;
    },
    enabled: enabled && regionId !== null,
    staleTime: year === null ? 60_000 : Infinity,
    placeholderData: keepPreviousData,
    retry,
  });
}

export function useBurial(regionId: number | null, enabled = true) {
  return useQuery<Burial, WorldViewError>({
    queryKey: ["burial", regionId],
    queryFn: ({ signal }) => getPublic<Burial>(`/api/regions/${regionId}/burial`, signal),
    enabled: enabled && regionId !== null,
    staleTime: 60_000,
    retry,
  });
}

/** A lineage's public card. In replay, the lineage as it was in that year. */
export function useLineageCard(lineageId: number, at: { worldId: number; year: number } | null) {
  return useQuery<LineageCardData, WorldViewError>({
    queryKey: ["lineage-card", lineageId, at?.worldId ?? null, at?.year ?? null],
    queryFn: ({ signal }) =>
      getPublic<LineageCardData>(
        `/api/lineages/${lineageId}${at ? `?world=${at.worldId}&year=${at.year}` : ""}`,
        signal,
      ),
    staleTime: at ? Infinity : 30_000,
    retry,
  });
}

export function useRanking(kind: RankingKind | null) {
  return useQuery<Ranking, WorldViewError>({
    queryKey: ["ranking", kind],
    queryFn: ({ signal }) => getPublic<Ranking>(`/api/rankings?kind=${kind}`, signal),
    enabled: kind !== null,
    staleTime: 60_000,
    retry,
  });
}
