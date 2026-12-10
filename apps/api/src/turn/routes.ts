import {
  ACTION_TYPES,
  type ActionInput,
  DILEMMA_ANSWERS,
  type Database,
  type StoredAction,
  type TurnContext,
  loadTurn,
  markBriefingSeen,
  submitAction,
} from "@civ/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ACTION_LABELS, actionAvailability } from "./availability";

/** What the world is facing this year, as far as a turn needs to know. */
export interface TurnSituation {
  id: number;
  kind: "event" | "dilemma";
}

export interface TurnRules {
  /** Years after birth before a character may learn: `births.childhoodYears`. */
  childhoodYears: number;
  /** What a character's risk is multiplied by for each missed turn in a row: `risk.missedTurnMultiplier`. */
  missedTurnMultiplier: number;
}

export interface TurnDeps {
  db: Database;
  /** The numbers a turn needs from the active ruleset. */
  rules: () => Promise<TurnRules>;
  /** When a year that began at the given moment closes. */
  yearDeadline: (yearStartedAt: Date) => Date;
  /**
   * The current situation for a world's year, or null. Situations arrive with a
   * later part; until then there is never one, so no dilemma answer is accepted.
   */
  situation?: (world: { id: number; year: number }) => Promise<TurnSituation | null>;
  now?: () => Date;
}

const NO_CHARACTER = {
  code: "NO_LIVING_CHARACTER",
  message: "You have no living character. You are waiting to be born.",
} as const;

const id = z.number().int().positive();

const actionBody = z.strictObject({
  // 'Work' and 'work' are both accepted.
  action_type: z.preprocess(
    (value) => (typeof value === "string" ? value.toLowerCase() : value),
    z.enum(ACTION_TYPES),
  ),
  target_project_id: id.nullish(),
  target_region_id: id.nullish(),
  dilemma_answer: z.enum(DILEMMA_ANSWERS).nullish(),
});

interface Refusal {
  status: 409 | 422;
  code: string;
  message: string;
}

const publicAction = (action: StoredAction) => ({
  action_type: action.actionType,
  label: ACTION_LABELS[action.actionType],
  dilemma_answer: action.dilemmaAnswer,
  target_project_id: action.targetProjectId,
  target_region_id: action.targetRegionId,
  submitted_at: action.submittedAt.toISOString(),
  updated_at: action.updatedAt.toISOString(),
});

/**
 * GET /api/me/turn and PUT /api/me/action.
 *
 * Both are private by their path. Neither returns anything about any other
 * character's choice, alone or in total: actions are blind.
 */
export function installTurn(app: FastifyInstance, deps: TurnDeps): void {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  const situationFor = deps.situation ?? (async () => null);

  const availabilityFor = (turn: TurnContext, childhoodYears: number) =>
    actionAvailability({
      worldYear: turn.world.year,
      learnFromYear: turn.character.learnFromYear ?? turn.character.bornYear + childhoodYears,
      childhoodYears,
      otherRegionCount: turn.otherRegions.length,
    });

  /** True once the year's deadline has passed or the resolver has started on it. */
  const isResolving = (turn: TurnContext, at: Date) =>
    turn.tickRunning || at.getTime() >= deps.yearDeadline(turn.yearStartedAt).getTime();

  // Registered after sign-in has loaded, so the session hook runs for these routes.
  app.after(() => {
    app.get("/api/me/turn", async (request, reply) => {
      const turn = await loadTurn(db, request.user!.id);
      if (!turn) return reply.code(404).send(NO_CHARACTER);

      const at = now();
      const [rules, situation] = await Promise.all([deps.rules(), situationFor(turn.world)]);
      const { childhoodYears } = rules;
      const misses = turn.character.missedTurns;

      return {
        server_now: at.toISOString(),
        world: { year: turn.world.year, era: turn.world.era },
        deadline_at: deps.yearDeadline(turn.yearStartedAt).toISOString(),
        /** True from the deadline until the next year begins. Nothing can be submitted. */
        resolving: isResolving(turn, at),
        lineage: turn.lineage,
        character: {
          id: turn.character.id,
          born_year: turn.character.bornYear,
          age: turn.world.year - turn.character.bornYear,
          region: turn.character.region,
          gold: turn.character.gold,
          missed_turns: misses,
          /** The first year this character may learn a skill. */
          can_learn_from_year:
            turn.character.learnFromYear ?? turn.character.bornYear + childhoodYears,
        },
        /**
         * What the character's risk is multiplied by after this many missed turns
         * in a row. 1 when they have missed none. Worked out here, from the
         * ruleset, so no client ever computes risk.
         */
        missed_turn_multiplier: rules.missedTurnMultiplier ** misses,
        /** False until the player dismisses the briefing shown before a first action. */
        briefing_seen: turn.character.briefingSeen,
        /** Personal goals for this life. Empty until the goals part exists. */
        goals: [],
        /** Played for the character if nothing is submitted before the deadline. */
        default_action: turn.character.defaultAction,
        default_action_label: ACTION_LABELS[turn.character.defaultAction],
        /** The caller's own choice for this year, or null. */
        action: turn.action ? publicAction(turn.action) : null,
        situation,
        actions: availabilityFor(turn, childhoodYears),
        /** Where Migrate can go. */
        migrate_targets: turn.otherRegions,
      };
    });

    // Records that the first-life briefing has been read. Safe to call twice.
    app.put("/api/me/briefing-seen", async (request, reply) => {
      const marked = await markBriefingSeen(db, request.user!.id);
      if (!marked) return reply.code(404).send(NO_CHARACTER);
      return { briefing_seen: true };
    });

    app.put("/api/me/action", async (request, reply) => {
      const body = actionBody.safeParse(request.body);
      if (!body.success) {
        const issue = body.error.issues[0];
        const field = issue?.path.join(".") || "body";
        return reply.code(400).send({
          code: "INVALID_ACTION",
          message:
            field === "action_type"
              ? "action_type must be one of: work, explore, build, rest, learn, migrate."
              : `${field}: ${issue?.message ?? "is not valid"}`,
        });
      }
      const action: ActionInput = {
        actionType: body.data.action_type,
        dilemmaAnswer: body.data.dilemma_answer ?? null,
        targetProjectId: body.data.target_project_id ?? null,
        targetRegionId: body.data.target_region_id ?? null,
      };

      // Read before the transaction: neither changes while a year is open.
      const { childhoodYears } = await deps.rules();
      const pending = await loadTurn(db, request.user!.id);
      if (!pending) return reply.code(404).send(NO_CHARACTER);
      const situation = await situationFor(pending.world);

      const result = await submitAction<Refusal>(
        db,
        { userId: request.user!.id, action, now },
        (turn) => {
          // The year moved on between the two reads above and the lock.
          if (turn.world.id !== pending.world.id || turn.world.year !== pending.world.year) {
            return { status: 409, code: "YEAR_RESOLVING", message: "Year is resolving" };
          }
          if (isResolving(turn, now())) {
            return { status: 409, code: "YEAR_RESOLVING", message: "Year is resolving" };
          }

          const chosen = availabilityFor(turn, childhoodYears).find(
            (entry) => entry.action_type === action.actionType,
          )!;
          if (!chosen.enabled) {
            return { status: 422, code: "ACTION_UNAVAILABLE", message: chosen.reason! };
          }

          if (action.actionType === "migrate") {
            if (action.targetRegionId === null) {
              return {
                status: 422,
                code: "MIGRATE_NEEDS_TARGET",
                message: "Choose a region to migrate to",
              };
            }
            if (!turn.otherRegions.some((region) => region.id === action.targetRegionId)) {
              return {
                status: 422,
                code: "INVALID_TARGET_REGION",
                message: "That region cannot be migrated to",
              };
            }
          } else if (action.targetRegionId !== null) {
            return {
              status: 422,
              code: "UNEXPECTED_TARGET_REGION",
              message: "Only Migrate takes a target region",
            };
          }

          if (action.targetProjectId !== null && action.actionType !== "build") {
            return {
              status: 422,
              code: "UNEXPECTED_TARGET_PROJECT",
              message: "Only Build takes a target project",
            };
          }

          if (action.dilemmaAnswer !== null && situation?.kind !== "dilemma") {
            return {
              status: 422,
              code: "NO_DILEMMA",
              message: "There is no dilemma to answer this year",
            };
          }
          return null;
        },
      );

      switch (result.status) {
        case "no_character":
          return reply.code(404).send(NO_CHARACTER);
        case "refused": {
          const { status, ...error } = result.refusal;
          return reply.code(status).send(error);
        }
        case "saved":
          return {
            year: result.turn.world.year,
            action: publicAction(result.action),
            missed_turns: 0,
          };
      }
    });
  });
}
