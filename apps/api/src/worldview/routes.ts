import { SOCIAL, WORLD_VIEW } from "@civ/config";
import {
  type Database,
  type LineageCard,
  RANKING_FILTERS,
  RANKING_MAX,
  RANKING_SCOPES,
  SEARCH_MAX,
  SEARCH_TYPES,
  type SearchHit,
  type WorldSnapshot,
  followLineage,
  isFollowing,
  listWorlds,
  loadBurialGround,
  loadLineageCard,
  loadRanking,
  loadRegionFigures,
  loadWorldSnapshot,
  ownLineageId,
  reportLineage,
  searchWorld,
  unfollowLineage,
} from "@civ/db";
import { PROJECT_NAMES } from "@civ/rules";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { optionalUser, requireUser } from "../auth/plugin";
import { hallBody } from "../chronicle/routes";

export interface WorldViewDeps {
  db: Database;
  now?: () => Date;
}

/** Rows a ranking returns when no size is asked for. */
const RANKING_SIZE = 10;

const id = z.coerce.number().int().min(1);
const idParams = z.object({ id });
const yearParams = z.object({ n: z.coerce.number().int().min(1) });
const worldQuery = z.object({ world: id.optional() });
const atQuery = z.object({ world: id.optional(), year: z.coerce.number().int().min(1).optional() });
const yearQuery = z.object({ year: z.coerce.number().int().min(1).optional() });
const figuresQuery = yearQuery.extend({ include: id.optional() });
const rankingQuery = z
  .object({
    filter: z.enum(RANKING_FILTERS).optional(),
    /** The name `filter` went by first. Still read. */
    kind: z.enum(RANKING_FILTERS).optional(),
    scope: z.enum(RANKING_SCOPES).optional(),
    worldId: id.optional(),
    limit: z.coerce.number().int().min(1).max(RANKING_MAX).optional(),
  })
  .refine((query) => query.filter !== undefined || query.kind !== undefined);
const searchQuery = z.object({
  q: z.string().trim().min(SOCIAL.searchMinLength).max(40),
  type: z.enum(SEARCH_TYPES).optional(),
});
const reportBody = z.strictObject({
  reason: z.string().trim().min(1).max(SOCIAL.reportReasonMax),
});

const NO_WORLD = { code: "NO_WORLD", message: "There is no world yet." } as const;
const NOT_FOUND = { code: "NOT_FOUND", message: "Nothing here by that id." } as const;
const NOT_YOUR_OWN = {
  code: "OWN_LINEAGE",
  message: "That is your own lineage.",
} as const;

/** One search hit as sent, with the address that opens it. */
function hitBody(hit: SearchHit) {
  if (hit.kind === "lineage") {
    return {
      kind: hit.kind,
      id: hit.id,
      name: hit.name,
      region_id: hit.regionId,
      link: `/lineages/${hit.id}`,
    };
  }
  if (hit.kind === "project") {
    return {
      kind: hit.kind,
      id: hit.id,
      name: hit.name,
      type: hit.type,
      region_id: hit.regionId,
      region_name: hit.regionName,
      state: hit.state,
      link: "/projects",
    };
  }
  return {
    kind: hit.kind,
    id: hit.id,
    name: hit.name,
    year: hit.year,
    region_id: hit.regionId,
    region_name: hit.regionName,
    link: `/monuments/${hit.id}`,
  };
}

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
    /** In words, for a lineage with no living character: it is waiting, or it is dead. */
    standing:
      card.status === "living"
        ? "living"
        : card.status === "queued" || card.status === "unborn"
          ? "waiting"
          : "dead",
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
 *   POST, DELETE /api/lineages/:id/follow   follow or stop following (signed in)
 *   POST /api/lineages/:id/report     report a lineage, usually for its name (signed in)
 *   GET /api/rankings?filter=&scope=  the top lineages by one public measure
 *   GET /api/search?q=&type=          find a lineage, a project or a monument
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
    // The hall of worlds: every ended world, newest first, and the records across them all.
    ...(await hallBody(db)),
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
    // For a signed-in reader: whether this is their own lineage, and whether they follow it.
    const viewer = request.user
      ? {
          own: (await ownLineageId(db, request.user.id)) === card.id,
          following: await isFollowing(db, { userId: request.user.id, lineageId: card.id }),
        }
      : null;
    return { ...cardBody(card), viewer };
  });

  app.post("/api/lineages/:id/follow", { preHandler: requireUser }, async (request, reply) => {
    const params = idParams.safeParse(request.params);
    if (!params.success) return invalid(reply);
    const result = await followLineage(db, {
      userId: request.user!.id,
      lineageId: params.data.id,
    });
    if (result.status === "not_found") return reply.code(404).send(NOT_FOUND);
    if (result.status === "own") return reply.code(400).send(NOT_YOUR_OWN);
    return { following: true };
  });

  app.delete("/api/lineages/:id/follow", { preHandler: requireUser }, async (request, reply) => {
    const params = idParams.safeParse(request.params);
    if (!params.success) return invalid(reply);
    await unfollowLineage(db, { userId: request.user!.id, lineageId: params.data.id });
    return { following: false };
  });

  app.post("/api/lineages/:id/report", { preHandler: requireUser }, async (request, reply) => {
    const params = idParams.safeParse(request.params);
    const body = reportBody.safeParse(request.body);
    if (!params.success) return invalid(reply);
    if (!body.success) {
      return reply.code(400).send({
        code: "INVALID_REASON",
        message: `Say why, in ${SOCIAL.reportReasonMax} letters or fewer.`,
      });
    }
    const result = await reportLineage(db, {
      userId: request.user!.id,
      lineageId: params.data.id,
      reason: body.data.reason,
      now: now(),
      maxPerHour: SOCIAL.reportsPerHour,
    });
    if (result.status === "not_found") return reply.code(404).send(NOT_FOUND);
    if (result.status === "own") return reply.code(400).send(NOT_YOUR_OWN);
    if (result.status === "too_many") {
      return reply.code(429).send({
        code: "TOO_MANY_REPORTS",
        message: "You have sent several reports in the last hour. Try again later.",
      });
    }
    return reply.code(result.status === "ok" ? 201 : 200).send({
      report: {
        id: result.report.id,
        status: result.report.status,
        created_at: result.report.createdAt.toISOString(),
      },
      already_reported: result.status === "exists",
    });
  });

  app.get("/api/rankings", async (request, reply) => {
    const query = rankingQuery.safeParse(request.query);
    if (!query.success) return invalid(reply);
    const filter = (query.data.filter ?? query.data.kind)!;
    const scope = query.data.scope ?? "world";
    const entries = await loadRanking(db, filter, query.data.limit ?? RANKING_SIZE, {
      scope,
      worldId: query.data.worldId ?? null,
    });
    return {
      filter,
      kind: filter,
      scope,
      entries: entries.map((entry) => ({
        lineage_id: entry.lineageId,
        lineage_name: entry.name,
        value: entry.value,
        region_id: entry.regionId,
        world_number: entry.worldNumber,
      })),
    };
  });

  // Registered once the plugins before it have loaded: the limit on searches is
  // attached to a route as it is declared, and only by a plugin already in place.
  app.after(() => {
    app.get(
      "/api/search",
      {
        preHandler: optionalUser,
        config: { rateLimit: { max: SOCIAL.searchPerMinute, timeWindow: "1 minute" } },
      },
      async (request, reply) => {
        const query = searchQuery.safeParse(request.query);
        if (!query.success) {
          return reply.code(400).send({
            code: "INVALID_SEARCH",
            message: `Type at least ${SOCIAL.searchMinLength} letters to search.`,
          });
        }
        const hits = await searchWorld(db, query.data.q, SEARCH_MAX, {
          type: query.data.type ?? null,
          projectNames: PROJECT_NAMES,
        });
        return { results: hits.map(hitBody) };
      },
    );
  });
}
