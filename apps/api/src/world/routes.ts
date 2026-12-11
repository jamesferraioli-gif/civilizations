import {
  type Database,
  type YearTotals,
  loadDashboard,
  loadQueueStanding,
  loadTickHealth,
  loadYearReview,
} from "@civ/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { optionalUser } from "../auth/plugin";
import { ACTION_LABELS } from "../turn/availability";

type RulesetOf = Parameters<typeof loadDashboard>[1];

export interface WorldDeps {
  db: Database;
  /** The active ruleset. */
  ruleset: () => Promise<RulesetOf>;
  /** When a year that began at the given moment closes. */
  yearDeadline: (yearStartedAt: Date) => Date;
  now?: () => Date;
}

/** How many past years the dashboard returns. */
const HISTORY_YEARS = 30;
/** How long after its deadline a year may go unresolved before the monitor calls it overdue. */
const OVERDUE_GRACE_MINUTES = 15;

const NO_WORLD = { code: "NO_ACTIVE_WORLD", message: "There is no world right now." } as const;

const totals = (year: YearTotals) => ({
  year: year.year,
  resolved_at: year.resolvedAt.toISOString(),
  population_start: year.populationStart,
  births: year.births,
  deaths: year.deaths,
  population_end: year.populationEnd,
  deaths_by_cause: year.deathsByCause,
  food: year.food,
  food_reserve_low: year.foodReserveLow,
  cataclysm: year.cataclysm,
});

/**
 * The world as anyone may see it, and each player's own view of their place in it.
 *
 *   GET /api/world/dashboard   public    totals for the active world
 *   GET /api/me/queue          private   the caller's place in the queue
 *   GET /api/me/review         private   one resolved year, as the caller lived it
 *   GET /health/tick           public    whether years are resolving on time
 *
 * Public responses hold totals only. Actions are blind: no response here says
 * what any other player chose, or how many chose what.
 */
export function installWorld(app: FastifyInstance, deps: WorldDeps): void {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());

  // Registered after sign-in has loaded, so the session hook runs for these routes.
  app.after(() => {
    app.get("/api/world/dashboard", { preHandler: optionalUser }, async (_request, reply) => {
      const dashboard = await loadDashboard(db, await deps.ruleset(), HISTORY_YEARS);
      if (!dashboard) return reply.code(503).send(NO_WORLD);

      const at = now();
      const deadline = deps.yearDeadline(dashboard.yearStartedAt);
      const last = dashboard.history.at(-1);
      return {
        server_now: at.toISOString(),
        world: {
          number: dashboard.world.number,
          year: dashboard.world.year,
          era: dashboard.world.era,
        },
        deadline_at: deadline.toISOString(),
        resolving: dashboard.tickRunning || at.getTime() >= deadline.getTime(),
        population: dashboard.population,
        queue: { length: dashboard.queueLength },
        food: { reserve: dashboard.foodReserve },
        // Risk indicators the civilization can act on. A cataclysm has none: nothing
        // here, or anywhere in this response, says when one may strike.
        risks: { food_reserve_low: dashboard.risks.foodReserveLow },
        knowledge: dashboard.knowledge,
        stability: dashboard.stability,
        previous_world: dashboard.previousWorld
          ? {
              number: dashboard.previousWorld.number,
              years_lasted: dashboard.previousWorld.yearsLasted,
              furthest_era: dashboard.previousWorld.furthestEra,
              cause: dashboard.previousWorld.cause,
            }
          : null,
        regions: dashboard.regions,
        last_year: last ? totals(last) : null,
        history: dashboard.history.map((year) => ({
          year: year.year,
          population_end: year.populationEnd,
          births: year.births,
          deaths: year.deaths,
        })),
      };
    });

    app.get("/api/me/queue", async (request, reply) => {
      const standing = await loadQueueStanding(db, request.user!.id, await deps.ruleset());
      if (standing.status !== "queued") {
        const messages = {
          living: "You have a living character.",
          no_lineage: "Name your lineage first.",
          not_queued: "You are not in a queue right now.",
        } as const;
        return reply.code(404).send({
          code: "NOT_IN_QUEUE",
          state: standing.status,
          message: messages[standing.status],
        });
      }

      const at = now();
      const deadline = deps.yearDeadline(standing.yearStartedAt);
      const projected = standing.projectedBirthYear;
      return {
        server_now: at.toISOString(),
        world: standing.world,
        deadline_at: deadline.toISOString(),
        resolving: standing.tickRunning || at.getTime() >= deadline.getTime(),
        lineage: standing.lineage,
        queue: {
          position: standing.position,
          length: standing.queueLength,
          joined_at: standing.joinedAt.toISOString(),
          /** An estimate, recalculated every year. Never a promise. Null when no room is in sight. */
          projected_birth_year: projected,
          /** Years from now until the projected birth. 0 means when this year resolves. */
          years_to_wait: projected === null ? null : projected - standing.world.year,
          is_estimate: true,
        },
        population: standing.population,
        last_life: standing.lastLife
          ? {
              born_year: standing.lastLife.bornYear,
              died_year: standing.lastLife.diedYear,
              cause_of_death: standing.lastLife.causeOfDeath,
              years_lived: standing.lastLife.diedYear - standing.lastLife.bornYear,
            }
          : null,
      };
    });

    const reviewQuery = z.object({ year: z.coerce.number().int().min(1).optional() });

    app.get("/api/me/review", async (request, reply) => {
      const query = reviewQuery.safeParse(request.query);
      if (!query.success) {
        return reply
          .code(400)
          .send({ code: "INVALID_YEAR", message: "year must be a whole number." });
      }
      const review = await loadYearReview(db, request.user!.id, query.data.year ?? null);
      if (review.status === "no_world") return reply.code(503).send(NO_WORLD);
      if (review.status === "no_such_year") {
        return reply.code(404).send({
          code: "YEAR_NOT_RESOLVED",
          message:
            review.lastYear === null
              ? "No year has been resolved yet."
              : "That year has not been resolved.",
          last_year: review.lastYear,
        });
      }

      const { you, totals: year } = review;
      return {
        year: year.year,
        world: { number: review.world.number, current_year: review.world.currentYear },
        /** The caller's own year. Nobody else's is ever returned. */
        you:
          you.outcome === "lived" || you.outcome === "died"
            ? {
                outcome: you.outcome,
                action: { action_type: you.action, label: ACTION_LABELS[you.action] },
                submitted: you.submitted,
                missed_turn: !you.submitted,
                gold_earned: you.goldEarned,
                cause_of_death: you.causeOfDeath,
                age: you.age,
              }
            : { outcome: you.outcome },
        world_year: totals(year),
        previous_year: year.year > review.firstYear ? year.year - 1 : null,
        next_year: year.year < review.lastYear ? year.year + 1 : null,
      };
    });
  });

  // For an uptime monitor: 200 while years resolve on time, 503 when one is
  // overdue or its last attempt failed. It says nothing about why; the reason
  // is in the worker's log and in tick_runs.
  app.get("/health/tick", async (_request, reply) => {
    const health = await loadTickHealth(db);
    if (!health.world || !health.yearStartedAt) {
      return reply.code(503).send({ status: "no_world" });
    }
    const at = now();
    const deadline = deps.yearDeadline(health.yearStartedAt);
    const minutesLate = (at.getTime() - deadline.getTime()) / 60_000;
    const status =
      health.currentRun?.status === "failed"
        ? "failed"
        : minutesLate > OVERDUE_GRACE_MINUTES
          ? "overdue"
          : "ok";
    return reply.code(status === "ok" ? 200 : 503).send({
      status,
      world: health.world,
      deadline_at: deadline.toISOString(),
      minutes_late: Math.max(0, Math.floor(minutesLate)),
      last_resolved: health.lastResolved
        ? {
            year: health.lastResolved.year,
            resolved_at: health.lastResolved.resolvedAt.toISOString(),
          }
        : null,
    });
  });
}
