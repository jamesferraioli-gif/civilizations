import {
  CATACLYSM_EVENTS,
  PROJECT_NAMES,
  type Ruleset,
  TERRAIN_NAMES,
  type TerrainType,
  type YearState,
  crowdingCapacity,
  neighboursOf,
} from "@civ/rules";
import { and, asc, eq, gte, isNull, sql } from "drizzle-orm";
import type { Database } from "./client";
import { loadModifiers } from "./situations";
import { loadYearProjects } from "./projects";
import { cataclysms, characters, regions, worlds } from "./schema";
import { loadRegionLinks } from "./year";

/**
 * The map as anyone may see it: every discovered region with its land, its
 * people, how full it is, what stands there and what has struck it lately.
 *
 * A region nobody has found is not in it at all: not its name, its land or its
 * place. Only how many places are still unexplored.
 */
export interface RegionView {
  id: number;
  name: string;
  terrain: TerrainType;
  terrainName: string;
  /** How many of the living are here. The queue and the dead are not counted. */
  population: number;
  /** How many it holds before it is crowded. */
  capacity: number;
  /** Population against what it holds before a crowding die-off can come. 1 is the limit. */
  density: number;
  crowded: boolean;
  discoveredYear: number | null;
  mapX: number;
  mapY: number;
  adjacentRegionIds: number[];
  projects: { id: number; name: string; state: string; progressPercent: number }[];
  recentDisasters: {
    type: string;
    name: string;
    year: number;
    tier: string;
    tollPercent: number;
  }[];
}

const PROJECT_WORDS: Record<string, string> = {
  open: "building",
  complete: "complete",
  decaying: "decaying",
  ruined: "ruined",
  destroyed: "destroyed",
};

export async function loadRegions(
  db: Database,
  ruleset: Ruleset,
): Promise<{
  world: { number: number; year: number; era: number };
  regions: RegionView[];
  /** Places on the map nobody has found yet. A count, and nothing about them. */
  hiddenCount: number;
} | null> {
  const [world] = await db
    .select({
      id: worlds.id,
      number: worlds.number,
      year: worlds.currentYear,
      era: worlds.era,
      sizedFor: worlds.sizedFor,
    })
    .from(worlds)
    .where(eq(worlds.status, "active"))
    .limit(1);
  if (!world) return null;
  const rows = await db
    .select()
    .from(regions)
    .where(and(eq(regions.worldId, world.id), eq(regions.discovered, true)))
    .orderBy(asc(regions.id));
  const counts = await db
    .select({ regionId: characters.regionId, people: sql<number>`count(*)`.mapWith(Number) })
    .from(characters)
    .where(and(eq(characters.worldId, world.id), isNull(characters.diedYear)))
    .groupBy(characters.regionId);
  const people = new Map(counts.map((row) => [row.regionId, row.people]));
  const [links, projectList, modifiers, struck] = await Promise.all([
    loadRegionLinks(db, world.id),
    loadYearProjects(db, world.id),
    loadModifiers(db, world.id, world.year),
    db
      .select()
      .from(cataclysms)
      .where(
        and(
          eq(cataclysms.worldId, world.id),
          gte(cataclysms.year, world.year - ruleset.regions.disasterMemoryYears),
        ),
      )
      .orderBy(asc(cataclysms.year)),
  ]);
  // Just enough of a year's state for the rules to say how much each region holds.
  const state = {
    world: { year: world.year, era: world.era, sizedFor: world.sizedFor },
    modifiers,
    projectList,
    regions: rows.map((row) => ({ ...row })),
  } as unknown as YearState;
  const eventNames = new Map(CATACLYSM_EVENTS.map((event) => [event.id as string, event.name]));
  const known = new Set(rows.map((row) => row.id));

  return {
    world: { number: world.number, year: world.year, era: world.era },
    hiddenCount: Math.max(ruleset.regions.max - rows.length, 0),
    regions: rows.map((row) => {
      const population = people.get(row.id) ?? 0;
      const capacity = Math.round(crowdingCapacity(state, row, ruleset));
      const density = capacity > 0 ? population / capacity / ruleset.attrition.densityLimit : 0;
      return {
        id: row.id,
        name: row.name,
        terrain: row.terrain as TerrainType,
        terrainName: TERRAIN_NAMES[row.terrain as TerrainType] ?? row.terrain,
        population,
        capacity,
        density,
        crowded: density >= 1,
        discoveredYear: row.discoveredYear,
        mapX: row.mapX,
        mapY: row.mapY,
        adjacentRegionIds: neighboursOf(links, row.id).filter((id) => known.has(id)),
        projects: projectList
          .filter((project) => project.regionId === row.id)
          .map((project) => ({
            id: project.id!,
            name: PROJECT_NAMES[project.type],
            state: PROJECT_WORDS[project.state] ?? project.state,
            progressPercent: Math.min(
              Math.floor((project.progress / project.labourRequired) * 100),
              100,
            ),
          })),
        recentDisasters: struck
          .filter((event) => event.regionIds.includes(row.id))
          .map((event) => ({
            type: event.type,
            name: eventNames.get(event.type) ?? event.type,
            year: event.year,
            tier: event.tier,
            tollPercent: Math.round(event.tollPct * 100),
          })),
      };
    }),
  };
}
