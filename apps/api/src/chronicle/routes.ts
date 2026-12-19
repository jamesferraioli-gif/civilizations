import {
  CHRONICLE_KINDS,
  CHRONICLE_PAGE,
  CHRONICLE_PAGE_MAX,
  type ChronicleRow,
  type Database,
  type HallWorld,
  loadChronicle,
  loadHall,
  loadMonument,
  loadNotableLives,
} from "@civ/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { optionalUser } from "../auth/plugin";

/**
 * The chronicle and the hall of worlds. Both public: players, the waiting and
 * spectators see the same thing.
 *
 *   GET /api/chronicle   the permanent history of a world, a page at a time
 *   GET /api/hall        every ended world and the records kept across them
 *   GET /api/monuments/:id   one monument: what it remembers and who was lost
 *
 * Every field sent is on a list in this file. Anything not on a list is left
 * out, so a new column can never reach the public by accident.
 */
export interface ChronicleDeps {
  db: Database;
}

const cursorShape = z
  .string()
  .regex(/^\d+:\d+$/)
  .transform((text) => {
    const [year, id] = text.split(":").map(Number);
    return { year: year!, id: id! };
  });

const chronicleQuery = z.object({
  world_id: z.coerce.number().int().positive().optional(),
  from: z.coerce.number().int().min(1).optional(),
  to: z.coerce.number().int().min(1).optional(),
  kind: z.enum(CHRONICLE_KINDS).optional(),
  order: z.enum(["oldest", "newest"]).optional(),
  /** Leave out single deaths and discoveries. */
  highlights: z.enum(["1", "true"]).optional(),
  cursor: cursorShape.optional(),
  limit: z.coerce.number().int().min(1).max(CHRONICLE_PAGE_MAX).optional(),
});

/** The fields of `data` that may be sent, for each kind of entry. Nothing else is. */
const DATA_FIELDS: Record<(typeof CHRONICLE_KINDS)[number], readonly string[]> = {
  era_change: ["fromEra", "fromName", "toEra", "toName"],
  regression: ["fromEra", "fromName", "toEra", "toName"],
  die_off: ["factors", "expectedToll", "luck", "finalToll", "living", "deaths"],
  cataclysm: ["type", "name", "tier", "regionIds", "toll", "living", "deaths", "effectYears"],
  death: ["lineageName", "cause", "regionId", "age"],
  discovery: ["lineageName", "found"],
  project_credit: ["projectId", "type", "name", "regionId", "builders"],
  notable_life: ["record", "lineageName", "years"],
};
const FACTOR_FIELDS = ["trigger", "imbalance", "expectedToll"] as const;
const BUILDER_FIELDS = ["lineageId", "name", "contribution", "rank"] as const;

const pick = (source: unknown, fields: readonly string[]): Record<string, unknown> => {
  const from = (source ?? {}) as Record<string, unknown>;
  return Object.fromEntries(
    fields.filter((field) => field in from).map((field) => [field, from[field]]),
  );
};
const each = (list: unknown, fields: readonly string[]) =>
  Array.isArray(list) ? list.map((item) => pick(item, fields)) : [];

/** A chronicle entry as anyone may see it. Built here and nowhere else. */
export function publicEntry(entry: ChronicleRow) {
  const data = pick(entry.data, DATA_FIELDS[entry.kind]);
  if ("factors" in data) data.factors = each(data.factors, FACTOR_FIELDS);
  if ("builders" in data) {
    // Sent in the order stored: largest contribution first. A builder whose
    // lineage is gone keeps their name and loses their link.
    data.builders = each(data.builders, BUILDER_FIELDS).map((builder) => ({
      ...builder,
      linkable: entry.linkable.includes(Number(builder.lineageId)),
    }));
  }
  return {
    id: entry.id,
    year: entry.year,
    kind: entry.kind,
    text: entry.text,
    /** Who the entry names, and whether each can still be linked to. */
    lineages: entry.lineageIds.map((id) => ({ id, linkable: entry.linkable.includes(id) })),
    data,
    monument_id: entry.monumentId,
  };
}

export function publicHallWorld(world: HallWorld) {
  return {
    world_id: world.worldId,
    number: world.number,
    furthest_era: world.furthestEra,
    furthest_era_name: world.furthestEraName,
    years_lasted: world.yearsLasted,
    cause: world.cause,
    planets_settled: world.planetsSettled,
    planets_alive: world.planetsAlive,
    thousand_year: world.thousandYear,
    ended_at: world.endedAt ? world.endedAt.toISOString() : null,
  };
}

/** The hall of worlds, as sent. Shared with GET /api/worlds. */
export async function hallBody(db: Database) {
  const hall = await loadHall(db);
  const { longestLivedLineage, longestWorld, furthestEra } = hall.records;
  return {
    ended: hall.worlds.map(publicHallWorld),
    records: {
      longest_lived_lineage: longestLivedLineage
        ? {
            lineage_id: longestLivedLineage.lineageId,
            name: longestLivedLineage.name,
            years: longestLivedLineage.years,
            linkable: longestLivedLineage.linkable,
          }
        : null,
      longest_world: longestWorld,
      furthest_era: furthestEra
        ? { number: furthestEra.number, era: furthestEra.era, era_name: furthestEra.eraName }
        : null,
    },
  };
}

export function installChronicle(app: FastifyInstance, deps: ChronicleDeps): void {
  const { db } = deps;
  app.after(() => {
    app.get("/api/chronicle", { preHandler: optionalUser }, async (request, reply) => {
      const query = chronicleQuery.safeParse(request.query);
      if (!query.success) {
        return reply.code(400).send({
          code: "INVALID_CHRONICLE_QUERY",
          message: "Check the years, the kind and the cursor.",
        });
      }
      const { world_id, from, to, kind, order, cursor, limit, highlights } = query.data;
      const page = await loadChronicle(db, {
        worldId: world_id ?? null,
        from: from ?? null,
        to: to ?? null,
        kind: kind ?? null,
        newestFirst: order === "newest",
        highlights: highlights !== undefined,
        cursor: cursor ?? null,
        limit: limit ?? CHRONICLE_PAGE,
      });
      if (!page.world) {
        return reply.code(404).send({ code: "NO_WORLD", message: "There is no such world." });
      }
      // Past years never change, so they can be kept; the present cannot.
      const settled = to !== undefined && to < page.world.year;
      reply.header("cache-control", settled ? "public, max-age=300" : "no-store");
      return {
        world: { id: page.world.id, number: page.world.number, year: page.world.year },
        entries: page.entries.map(publicEntry),
        next_cursor: page.next ? `${page.next.year}:${page.next.id}` : null,
        // The notable lives as they stand, with the first page only.
        ...(cursor
          ? {}
          : {
              notable_lives: (await loadNotableLives(db)).map((life) => ({
                record: life.record,
                lineage_id: life.lineageId,
                name: life.name,
                years: life.years,
                since_year: life.year,
              })),
            }),
      };
    });

    app.get("/api/monuments/:id", { preHandler: optionalUser }, async (request, reply) => {
      const params = z.object({ id: z.coerce.number().int().positive() }).safeParse(request.params);
      if (!params.success) {
        return reply
          .code(400)
          .send({ code: "INVALID_REQUEST", message: "That request is not valid." });
      }
      const monument = await loadMonument(deps.db, params.data.id);
      if (!monument) {
        return reply.code(404).send({ code: "NOT_FOUND", message: "Nothing here by that id." });
      }
      return {
        id: monument.id,
        world_number: monument.worldNumber,
        year: monument.year,
        region_id: monument.regionId,
        region_name: monument.regionName,
        toll_pct: monument.tollPct,
        kind: monument.kind,
        text: monument.text,
        /** Every lineage lost that can still be named. `lost_count` counts them all. */
        lost: monument.lost.map((row) => ({ lineage_id: row.lineageId, name: row.name })),
        lost_count: monument.lostCount,
      };
    });

    app.get("/api/hall", { preHandler: optionalUser }, async () => hallBody(db));
  });
}
