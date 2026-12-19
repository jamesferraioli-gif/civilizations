import { WORLD_VIEW } from "@civ/config";
import {
  type Database,
  type LineageCard,
  RANKING_KINDS,
  type WorldSnapshot,
  listWorlds,
  loadBurialGround,
  loadLineageCard,
  loadRanking,
  loadRegionFigures,
  loadWorldSnapshot,
  searchWorld,
} from "@civ/db";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";

export interface WorldViewDeps {
  db: Database;
  now?: () => Date;
}

const RANKING_SIZE = 10;
const SEARCH_SIZE = 8;

const id = z.coerce.number().int().min(1);
const idParams = z.object({ id });
const yearParams = z.object({ n: z.coerce.number().int().min(1) });
const worldQuery = z.object({ world: id.optional() });
const atQuery = z.object({ world: id.optional(), year: z.coerce.number().int().min(1).optional() });
const yearQuery = z.object({ year: z.coerce.number().int().min(1).optional() });
const figuresQuery = yearQuery.extend({ include: id.optional() });
const rankingQuery = z.object({ kind: z.enum(RANKING_KINDS) });
const searchQuery = z.object({ q: z.string().trim().min(1).max(40) });

const NO_WORLD = { code: "NO_WORLD", message: "There is no world yet." } as const;
const NOT_FOUND = { code: "NOT_FOUND", message: "Nothing here by that id." } as const;
const invalid = (reply: FastifyReply) =>
  reply.code(400).send({ code: "INVALID_REQUEST", message: "That request is not valid." });

function snapshotBody(snapshot: WorldSnapshot, now: Date) {
  return {
    server_now: now.toISOString(),
    world: {
      id: snapshot.world.id,
      number: snapshot.world.number,
      status: snapshot.world.status,
      current_year: snapshot.world.currentYear,
      last_resolved_year: snapshot.world.lastResolvedYear,
      era: snapshot.world.era,
    },
    year: snapshot.year,
    live: snapshot.live,
    regions: snapshot.regions.map((region) => ({
      id: region.id,
      discovered: region.discovered,
      name: region.name,
      terrain: region.terrain,
      kind: region.kind,
      population: region.population,
      cap: region.capacity,
    })),
    cataclysms: snapshot.cataclysms.map((cataclysm) => ({
      id: cataclysm.id,
      year: cataclysm.year,
      tier: cataclysm.tier,
      type: cataclysm.type,
      region_ids: cataclysm.regionIds,
      effect_years: cataclysm.effectYears,
      ends_year: cataclysm.endsYear,
    })),
    // Windfalls and planets arrive with later parts. The lists are here now so
    // the world view draws them the day they hold something.
    windfalls: [] as never[],
    projects: snapshot.projects.map((project) => ({
      id: project.id,
      type: project.type,
      region_id: project.regionId,
      progress: Math.floor(project.progress),
      labour_required: Math.round(project.labourRequired),
      state: project.state,
    })),
    planets: [] as never[],
    monuments: snapshot.monuments.map((monument) => ({
      id: monument.id,
      year: monument.year,
      region_id: monument.regionId,
      cause: monument.cause,
      deaths: monument.deaths,
      toll: monument.toll,
    })),
    cataclysm_years: snapshot.cataclysmYears,
    mapping: WORLD_VIEW,
  };
}

/** The public card. Written out field by field: nothing private can ride along. */
function cardBody(card: LineageCard) {
  return {
    id: card.id,
    name: card.name,
    status: card.status,
    life: card.life
      ? {
          world_number: card.life.worldNumber,
          born_year: card.life.bornYear,
          years: card.life.years,
          region_id: card.life.regionId,
          region_name: card.life.regionName,
          skill: card.life.skill,
          skill_level: card.life.skillLevel,
        }
      : null,
    queue_position: card.queuePosition,
    lives: card.record.lives,
    longest_life: card.record.longestLife,
    eras_witnessed: card.record.erasWitnessed,
    die_offs_survived: card.record.dieOffsSurvived,
    goals_completed: card.record.goalsCompleted,
    discoveries: card.record.discoveries,
    projects_contributed: card.record.projectsContributed,
    past_lives: card.pastLives.map((life) => ({
      world_number: life.worldNumber,
      born_year: life.bornYear,
      died_year: life.diedYear,
      cause: life.cause,
      region_name: life.regionName,
    })),
  };
}

/**
 * What the world view reads. Every route is public and needs no sign-in:
 * spectators, the queued and the living all see the same world.
 *
 *   GET /api/regions                  the world now (or an ended world, ?world=)
 *   GET /api/world/year/:n            the world as year n ended
 *   GET /api/worlds                   every world there has been
 *   GET /api/regions/:id/figures      who stands in a region
 *   GET /api/regions/:id/burial       a region's dead
 *   GET /api/lineages/:id             a lineage's public card
 *   GET /api/rankings?kind=           the top living lineages of one kind
 *   GET /api/search?q=                find a lineage by name
 *
 * Today's choices stay secret: no response here holds the action chosen for the
 * year now being lived, a dilemma answer or gold. What someone did in a year
 * that has already been resolved is public, so figures can act it out.
 */
export function installWorldView(app: FastifyInstance, deps: WorldViewDeps): void {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());

  app.get("/api/regions", async (request, reply) => {
    const query = worldQuery.safeParse(request.query);
    if (!query.success) return invalid(reply);
    const result = await loadWorldSnapshot(db, {
      worldId: query.data.world ?? null,
      monumentToll: WORLD_VIEW.monumentToll,
    });
    if (result.status !== "ok") return reply.code(404).send(NO_WORLD);
    return snapshotBody(result.snapshot, now());
  });

  app.get("/api/world/year/:n", async (request, reply) => {
    const params = yearParams.safeParse(request.params);
    const query = worldQuery.safeParse(request.query);
    if (!params.success || !query.success) return invalid(reply);
    const result = await loadWorldSnapshot(db, {
      worldId: query.data.world ?? null,
      year: params.data.n,
      monumentToll: WORLD_VIEW.monumentToll,
    });
    if (result.status === "no_world") return reply.code(404).send(NO_WORLD);
    if (result.status === "no_such_year") {
      return reply.code(404).send({
        code: "NO_SUCH_YEAR",
        message: "That year has not happened in this world.",
        last_year: result.lastYear,
      });
    }
    return snapshotBody(result.snapshot, now());
  });

  app.get("/api/worlds", async () => ({
    worlds: (await listWorlds(db)).map((world) => ({
      id: world.id,
      number: world.number,
      status: world.status,
      last_year: world.lastYear,
      era: world.era,
    })),
  }));

  app.get("/api/regions/:id/figures", async (request, reply) => {
    const params = idParams.safeParse(request.params);
    const query = figuresQuery.safeParse(request.query);
    if (!params.success || !query.success) return invalid(reply);
    const figures = await loadRegionFigures(
      db,
      params.data.id,
      query.data.year ?? null,
      query.data.include ?? null,
    );
    if (!figures) return reply.code(404).send(NOT_FOUND);
    return {
      figures: figures.map((figure) => ({
        id: figure.id,
        lineage_name: figure.name,
        skill_id: figure.skillId,
        seed: figure.seed,
        // What they did last year, so the world can show them doing it. Never today's choice.
        last_action: WORLD_VIEW.showLastActions ? figure.lastAction : null,
      })),
    };
  });

  app.get("/api/regions/:id/burial", async (request, reply) => {
    const params = idParams.safeParse(request.params);
    if (!params.success) return invalid(reply);
    const burial = await loadBurialGround(db, params.data.id);
    if (!burial) return reply.code(404).send(NOT_FOUND);
    return {
      dead: burial.dead.map((entry) => ({
        lineage_id: entry.lineageId,
        lineage_name: entry.name,
        died_year: entry.diedYear,
        cause: entry.cause,
        queued: entry.queued,
      })),
      more: burial.more,
    };
  });

  app.get("/api/lineages/:id", async (request, reply) => {
    const params = idParams.safeParse(request.params);
    const query = atQuery.safeParse(request.query);
    if (!params.success || !query.success) return invalid(reply);
    const { world, year } = query.data;
    const card = await loadLineageCard(
      db,
      params.data.id,
      world !== undefined && year !== undefined ? { worldId: world, year } : null,
    );
    if (!card) return reply.code(404).send(NOT_FOUND);
    return cardBody(card);
  });

  app.get("/api/rankings", async (request, reply) => {
    const query = rankingQuery.safeParse(request.query);
    if (!query.success) return invalid(reply);
    return {
      kind: query.data.kind,
      entries: (await loadRanking(db, query.data.kind, RANKING_SIZE)).map((entry) => ({
        lineage_id: entry.lineageId,
        lineage_name: entry.name,
        value: entry.value,
        region_id: entry.regionId,
      })),
    };
  });

  app.get("/api/search", async (request, reply) => {
    const query = searchQuery.safeParse(request.query);
    if (!query.success) return invalid(reply);
    return {
      results: (await searchWorld(db, query.data.q, SEARCH_SIZE)).map((hit) => ({
        kind: hit.kind,
        id: hit.id,
        name: hit.name,
        region_id: hit.regionId,
      })),
    };
  });
}
