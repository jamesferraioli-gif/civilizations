import { type Database, type RegionView, loadRegions } from "@civ/db";
import type { Ruleset } from "@civ/rules";
import type { FastifyInstance } from "fastify";
import { optionalUser } from "../auth/plugin";

/**
 * The map.
 *
 *   GET /api/world/regions   public   every discovered region, and how many places are still unexplored
 *
 * (GET /api/regions is the 3D world's own snapshot, in worldview/routes.ts. This
 * is the map as a list, with what the world view does not draw.)
 *
 * Totals only: how many live in a region, never who, what they chose or what
 * they hold. A region nobody has found is not in the response at all.
 */
export interface RegionDeps {
  db: Database;
  ruleset: () => Promise<Ruleset>;
}

const NO_WORLD = { code: "NO_ACTIVE_WORLD", message: "There is no world right now." } as const;

/** A region as anyone may see it. Built here and nowhere else. */
export function publicRegion(region: RegionView) {
  return {
    id: region.id,
    name: region.name,
    terrain: region.terrain,
    terrain_name: region.terrainName,
    population: region.population,
    capacity: region.capacity,
    /** Population as a percentage of what the region holds before it is crowded. */
    density_percent: Math.round(region.density * 100),
    crowded: region.crowded,
    discovered_year: region.discoveredYear,
    map_x: region.mapX,
    map_y: region.mapY,
    adjacent_region_ids: region.adjacentRegionIds,
    projects: region.projects.map((project) => ({
      id: project.id,
      name: project.name,
      state: project.state,
      progress_percent: project.progressPercent,
    })),
    recent_disasters: region.recentDisasters.map((event) => ({
      type: event.type,
      name: event.name,
      year: event.year,
      tier: event.tier,
      toll_percent: event.tollPercent,
    })),
  };
}

export function installRegions(app: FastifyInstance, deps: RegionDeps): void {
  app.after(() => {
    app.get("/api/world/regions", { preHandler: optionalUser }, async (_request, reply) => {
      const found = await loadRegions(deps.db, await deps.ruleset());
      if (!found) return reply.code(503).send(NO_WORLD);
      return {
        world: found.world,
        regions: found.regions.map(publicRegion),
        hidden_count: found.hiddenCount,
      };
    });
  });
}
