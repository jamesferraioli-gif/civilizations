import {
  type Database,
  type YearTotals,
  bornNow,
  findLineageForUser,
  loadAttritionCalculation,
  loadDashboard,
  loadPublicSituation,
  loadEraProgress,
  loadQueueStanding,
  loadTickHealth,
  loadYearReview,
  loadMeteorNotice,
  type PredictionView,
  loadPredictionStanding,
  submitPrediction,
} from "@civ/db";
import {
  type AttritionTrigger,
  PREDICTION_KINDS,
  type RiskLevel,
  isOpenForBirth,
} from "@civ/rules";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { optionalUser } from "../auth/plugin";
import { ACTION_LABELS } from "../turn/availability";
import { publicSplit } from "../turn/routes";

const predictionRequest = z.strictObject({
  kind: z.enum(PREDICTION_KINDS),
  /** True for "it will happen". */
  answer: z.boolean(),
});

/** A guess as its maker sees it. */
const predictionBody = (prediction: PredictionView) => ({
  id: prediction.id,
  year: prediction.year,
  kind: prediction.kind,
  answer: prediction.answer,
  resolved: prediction.resolved,
  correct: prediction.correct,
  resolves_by_year: prediction.resolvesByYear,
});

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
  windfall: year.windfall,
  reasons: year.reasons,
});

/**
 * The world as anyone may see it, and each player's own view of their place in it.
 *
 *   GET /api/world/dashboard   public    totals for the active world
 *   GET /api/world/era         public    progress toward the next era, transition risk, upkeep
 *   GET /api/world/situation   public    the card a year is lived under; a dilemma's split once resolved
 *   GET /api/attrition/:id     public    the published calculation of one die-off
 *   GET /api/me/queue          private   the caller's place in the queue
 *   GET /api/me/review         private   one resolved year, as the caller lived it
 *   GET /health/tick           public    whether years are resolving on time
 *
 * Public responses hold totals only. Actions are blind: no response here says
 * what any other player chose, or how many chose what.
 */
/** Survival scores and cut-offs are given out of this, as whole numbers. */
const SCORE_MAX = 100;

/** The levels as players read them. "elevated" is shown as Raised. */
export const LEVEL_LABELS: Record<RiskLevel, string> = {
  low: "Low",
  elevated: "Raised",
  high: "High",
  severe: "Severe",
};

export const TRIGGER_NAMES: Record<AttritionTrigger, string> = {
  era_transition: "Era transition",
  skill_out_of_band: "Skill outside its band",
  food_shortage_or_surplus: "Food",
  density: "Crowding and disease",
  low_stability: "Low stability",
};

export function installWorld(app: FastifyInstance, deps: WorldDeps): void {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());

  // Registered after sign-in has loaded, so the session hook runs for these routes.
  app.after(() => {
    app.get("/api/world/dashboard", { preHandler: optionalUser }, async (_request, reply) => {
      const dashboard = await loadDashboard(db, await deps.ruleset(), HISTORY_YEARS);
      if (!dashboard) return reply.code(503).send(NO_WORLD);
      const meteor = await loadMeteorNotice(db, await deps.ruleset());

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
        /** Attrition warning signs: level and cause, never a chance or a date. */
        warnings: dashboard.warnings,
        /**
         * Present only while a Planetary defence stands and has a meteor in
         * sight: how many years off it is. The one disaster everyone can be told
         * of. With no defence, nothing here says anything about what is to come.
         */
        ...(meteor ? { meteor_warning: { in_years: meteor.inYears } } : {}),
        /**
         * One level for each of the five attrition triggers. A word for the
         * level and a cause where there is one: never a chance, a countdown or a date.
         */
        risk_levels: dashboard.riskLevels.map((risk) => ({
          trigger: risk.trigger,
          name: TRIGGER_NAMES[risk.trigger],
          level: risk.level,
          label: LEVEL_LABELS[risk.level],
          reason: risk.reason,
        })),
        /** The four levels in order, with their labels, so no client decides a level itself. */
        risk_scale: dashboard.riskScale.map((step) => ({
          level: step.level,
          label: LEVEL_LABELS[step.level],
          from: step.from,
        })),
        /**
         * How long since a cataclysm last struck: information only. It does not
         * say when, or whether, another will come. Null when none ever has.
         */
        years_since_cataclysm:
          dashboard.lastCataclysmYear === null
            ? null
            : dashboard.world.year - dashboard.lastCataclysmYear,
        /** Windfalls whose effect is still running. */
        windfalls: dashboard.activeWindfalls.map((windfall) => ({
          type: windfall.type,
          name: windfall.name,
          years_left: windfall.endsYear - dashboard.world.year + 1,
        })),
        knowledge: dashboard.knowledge,
        stability: dashboard.stability,
        // The political structure: nobody chooses it. A level and a cause for
        // the strain on it, never when or whether it will break.
        politics: {
          structure: {
            id: dashboard.politics.structure.id,
            name: dashboard.politics.structure.name,
            since_year: dashboard.politics.structure.sinceYear,
            strengths: dashboard.politics.structure.strengths,
            costs: dashboard.politics.structure.costs,
          },
          scales: dashboard.politics.scales,
          turnout: dashboard.politics.turnout,
          strain: dashboard.politics.strain,
          can_break: dashboard.politics.canBreak,
          readings: dashboard.politics.readings,
        },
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

    // The situation the whole world faces this year, or faced in a past year.
    // Open to anyone, signed in or not. A dilemma's split is only ever here for
    // a year that has resolved: never for the year being lived.
    app.get("/api/world/situation", { preHandler: optionalUser }, async (request, reply) => {
      const query = reviewQuery.safeParse(request.query);
      if (!query.success) {
        return reply
          .code(400)
          .send({ code: "INVALID_YEAR", message: "year must be a whole number." });
      }
      const found = await loadPublicSituation(db, query.data.year ?? null);
      if (found.status === "no_world") return reply.code(503).send(NO_WORLD);
      if (found.status === "no_such_year") {
        return reply.code(404).send({
          code: "YEAR_NOT_REACHED",
          message: "That year has not begun.",
          current_year: found.currentYear,
        });
      }
      const { situation, world } = found;
      const dilemma = situation.kind === "dilemma";
      return {
        world: { number: world.number, current_year: world.currentYear },
        year: situation.year,
        kind: situation.kind,
        title: situation.title,
        body: situation.body,
        ...(dilemma ? { answer_a: situation.answerA, answer_b: situation.answerB } : {}),
        /** What a condition changes this year: plain words, and the multipliers behind them. */
        effects: situation.effects,
        effect: situation.effect
          ? {
              food_mult: situation.effect.foodMult,
              work_mult: situation.effect.workMult,
              explore_chance_mult: situation.effect.exploreChanceMult,
              rest_risk_mult: situation.effect.restRiskMult,
            }
          : null,
        /** Null until the year has resolved. */
        dilemma_split: situation.dilemmaSplit ? publicSplit(situation.dilemmaSplit) : null,
      };
    });

    // The published calculation of one die-off. Open to anyone. Totals and
    // weights only: no character, no individual roll, no gold, no action.
    app.get("/api/attrition/:id", { preHandler: optionalUser }, async (request, reply) => {
      const params = z.object({ id: z.coerce.number().int().min(1) }).safeParse(request.params);
      const found = params.success
        ? await loadAttritionCalculation(db, params.data.id, await deps.ruleset())
        : null;
      if (!found) {
        return reply.code(404).send({ code: "NOT_FOUND", message: "There is no such die-off." });
      }
      return {
        id: found.id,
        world: found.world,
        year: found.year,
        triggers: found.triggers.map((trigger) => ({
          trigger: trigger.trigger,
          name: TRIGGER_NAMES[trigger.trigger as AttritionTrigger] ?? trigger.trigger,
          active: trigger.active,
          fired: trigger.fired,
          level: trigger.level,
          level_label: LEVEL_LABELS[trigger.level as RiskLevel] ?? trigger.level,
          reason: trigger.reason,
          expected_toll: trigger.expectedToll,
          note: trigger.label,
        })),
        expected_toll: found.expectedToll,
        luck: found.luck,
        relief: found.relief,
        final_toll: found.finalToll,
        living: found.living,
        deaths: found.deaths,
        weights: found.weights,
        chances: {
          average: found.chances.average,
          highest: found.chances.highest,
          lowest: found.chances.lowest,
          at_cap: found.chances.atCap,
        },
      };
    });

    app.get("/api/world/era", { preHandler: optionalUser }, async (_request, reply) => {
      const progress = await loadEraProgress(db, await deps.ruleset());
      if (!progress) return reply.code(503).send(NO_WORLD);
      // Written out field by field, never spread: totals and shares only. The
      // transition's risk is a word. No date, countdown or chance is ever sent.
      return {
        year: progress.year,
        era: progress.era,
        highest_era: progress.highestEra,
        regressions: progress.regressions,
        summary: progress.summary,
        next: progress.next
          ? {
              number: progress.next.number,
              name: progress.next.name,
              held_before: progress.next.held,
              knowledge: progress.next.knowledge,
              gateway: {
                skill_id: progress.next.gateway.skillId,
                skill: progress.next.gateway.skill,
                share: progress.next.gateway.share,
                required: progress.next.gateway.required,
                met: progress.next.gateway.met,
              },
              years: {
                in_era: progress.next.years.inEra,
                minimum: progress.next.years.minimum,
                met: progress.next.years.met,
              },
            }
          : null,
        transition:
          progress.transition.state === "in_progress"
            ? {
                state: "in_progress",
                at_risk: progress.transition.atRisk,
                risk: progress.transition.level,
                gateway: progress.transition.gateway,
              }
            : { state: "none" },
        prospect: progress.prospect
          ? { at_risk: progress.prospect.atRisk, risk: progress.prospect.level }
          : null,
        upkeep: progress.upkeep
          ? {
              status: progress.upkeep.status,
              population: progress.upkeep.population,
              core_skills: progress.upkeep.coreSkills,
              years_below: progress.upkeep.yearsBelow,
              years_to_fall: progress.upkeep.yearsToFall,
              falls_to: progress.upkeep.fallsTo,
            }
          : null,
        collapse: progress.collapse
          ? {
              line: progress.collapse.line,
              living: progress.collapse.living,
              recent_peak: progress.collapse.recentPeak,
              margin: progress.collapse.margin,
            }
          : null,
      };
    });

    app.post("/api/me/prediction", async (request, reply) => {
      const body = predictionRequest.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({
          code: "INVALID_PREDICTION",
          message: "Choose what to guess at, and yes or no.",
        });
      }
      const result = await submitPrediction(db, {
        userId: request.user!.id,
        kind: body.data.kind,
        answer: body.data.answer,
        ruleset: await deps.ruleset(),
      });
      if (result.status === "living") {
        return reply.code(403).send({
          code: "LIVING",
          message: "Only those waiting to be born can guess at what is coming.",
        });
      }
      if (result.status === "not_queued") {
        return reply.code(403).send({
          code: "NOT_IN_QUEUE",
          message: "You are not in the line right now.",
        });
      }
      if (result.status === "already_made") {
        return reply.code(409).send({
          code: "ALREADY_PREDICTED",
          message: "You have already made this year's guess.",
          prediction: predictionBody(result.prediction),
        });
      }
      return reply.code(201).send({ prediction: predictionBody(result.prediction) });
    });

    app.get("/api/me/queue", async (request, reply) => {
      const ruleset = await deps.ruleset();
      const standing = await loadQueueStanding(db, request.user!.id, ruleset);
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

      const guesses = await loadPredictionStanding(db, request.user!.id, ruleset);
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
        /**
         * Guesses made while waiting. A right one earns foresight: a share of the line.
         * Only ever sent to the one who made them.
         */
        predictions: {
          /** A share of the line, and what that share is worth in places today. */
          foresight: guesses?.foresight ?? 0,
          foresight_cap: ruleset.foresight.capPerLife,
          places_now: guesses?.placesNow ?? 0,
          worth: {
            die_off_this_year: ruleset.foresight.perYearPrediction,
            era_advance_within_10: ruleset.foresight.perTenYearPrediction,
          },
          window_years: ruleset.foresight.eraWindowYears,
          this_year: guesses?.thisYear ? predictionBody(guesses.thisYear) : null,
          past: (guesses?.past ?? []).map(predictionBody),
        },
        population: standing.population,
        /** While the world is small, nobody waits: POST /api/me/born starts a life now. */
        can_be_born_now: isOpenForBirth(
          { ...standing.population, peakLiving: standing.peakLiving },
          ruleset,
        ),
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

    // A queued player starts a new life now, while the world is small enough
    // that nobody waits. Otherwise they wait for the yearly births as usual.
    app.post("/api/me/born", async (request, reply) => {
      const lineage = await findLineageForUser(db, request.user!.id);
      if (!lineage) {
        return reply.code(404).send({ code: "NO_LINEAGE", message: "Name your lineage first." });
      }
      const result = await bornNow(db, {
        lineageId: lineage.id,
        ruleset: await deps.ruleset(),
        now: now(),
      });
      switch (result.status) {
        case "born":
          return reply.code(201).send({ status: "born", year: result.year });
        case "not_queued":
          return reply.code(409).send({
            code: "NOT_IN_QUEUE",
            message: "You are not waiting to be born: you may already have a living character.",
          });
        case "closed":
          return reply.code(409).send({
            code: "QUEUE_CLOSED",
            message: "The world is busy enough that new lives begin with the yearly births.",
          });
        case "no_world":
          return reply.code(503).send(NO_WORLD);
      }
    });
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
                /** Their own ledger for the year, by reason. Never anyone else's. */
                gold: you.gold,
                goals:
                  you.goals?.map((goal) => ({
                    id: goal.goalId,
                    description: goal.description,
                    type: goal.type,
                    progress: goal.progress,
                    target: goal.target,
                    completed: goal.completedYear !== null,
                    completed_year: goal.completedYear,
                    /** True when this was the year that completed it. */
                    completed_this_year: goal.completedYear === year.year,
                  })) ?? null,
                cause_of_death: you.causeOfDeath,
                age: you.age,
              }
            : { outcome: you.outcome },
        world_year: totals(year),
        /**
         * The card the year was lived under. For a dilemma: how it came out, as
         * published, and the caller's own answer (nobody else's is ever returned).
         */
        situation: {
          kind: review.situation.kind,
          title: review.situation.title,
          body: review.situation.body,
          effects: review.situation.effects,
          dilemma:
            review.situation.kind === "dilemma"
              ? {
                  options: { a: review.situation.answerA, b: review.situation.answerB },
                  your_answer:
                    you.outcome === "lived" || you.outcome === "died" ? you.dilemmaAnswer : null,
                  split: review.situation.dilemmaSplit
                    ? publicSplit(review.situation.dilemmaSplit)
                    : null,
                }
              : null,
        },
        /**
         * That year's die-off, if there was one: where its published
         * calculation is, and the caller's own survival score against the
         * cut-off. A score at or above the cut-off survived.
         */
        die_off:
          review.attritionEventId === null
            ? null
            : {
                id: review.attritionEventId,
                you:
                  (you.outcome === "lived" || you.outcome === "died") && you.survival
                    ? {
                        survival_score: Math.floor(you.survival.roll * SCORE_MAX),
                        cut_off: Math.ceil(you.survival.risk * SCORE_MAX),
                        survived: !you.survival.died,
                      }
                    : null,
              },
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
