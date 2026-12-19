import {
  ACTION_TYPES,
  type ActionInput,
  type Database,
  DILEMMA_ANSWERS,
  findTurnEmail,
  type GoalView,
  loadGoalViews,
  loadSituationView,
  loadSkillCatalogue,
  loadTurn,
  loadWarnedEvents,
  markBriefingSeen,
  openYear,
  type SituationView,
  type StoredAction,
  submitAction,
  type TurnContext,
  loadOwnContributions,
} from "@civ/db";
import {
  type DilemmaSplit,
  LEARN_MODES,
  RULESET_DEFAULTS,
  type Ruleset,
  type SkillDef,
  warningsFor,
} from "@civ/rules";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { checkTurnLearn, learnOptions } from "../skills/learning";
import { optionalUser } from "../auth/plugin";
import { EMAIL_ACTIONS } from "../email/send";
import { ACTION_LABELS, turnAvailability } from "./availability";

/** What the world is facing this year: the card everyone sees. */
export interface TurnSituation {
  /** The card's id. Null for a year with nothing drawn. */
  id: number | null;
  kind: "quiet" | "condition" | "dilemma";
  title?: string | null;
  description?: string | null;
  /** What a condition changes this year, in plain words. */
  effects?: string[];
  /** The two answers of a dilemma. */
  options?: { a: string; b: string } | null;
}

/** A resolved dilemma's result: counts and shares for each answer, and which carried. */
export const publicSplit = (split: DilemmaSplit) => ({
  counts: split.counts,
  shares: split.shares,
  carried: split.carried,
  common_good: split.commonGood,
  common_good_carried: split.commonGoodCarried,
  /** True when the common-good side was paid its extra gold. Not so before gold exists. */
  gold_paid: split.goldPaid ?? false,
});

const turnSituation = (view: SituationView): TurnSituation => ({
  id: view.id,
  kind: view.kind,
  title: view.title,
  description: view.body,
  effects: view.effects,
  options:
    view.kind === "dilemma" && view.answerA !== null && view.answerB !== null
      ? { a: view.answerA, b: view.answerB }
      : null,
});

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
   * The current situation for a world's year, or null. Left out, it is read
   * from the database: the card drawn when the year before resolved.
   */
  situation?: (world: { id: number; year: number }) => Promise<TurnSituation | null>;
  /** The active ruleset, for what learning costs and allows. */
  ruleset?: () => Promise<Ruleset>;
  /** The skill catalogue. Left out, it is read from the database. */
  skills?: () => Promise<SkillDef[]>;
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
  // For Learn: which skill, and whether to learn it or upgrade it.
  target_skill_id: z.string().min(1).max(64).nullish(),
  learn_mode: z.enum(LEARN_MODES).nullish(),
  dilemma_answer: z.enum(DILEMMA_ANSWERS).nullish(),
});

const emailTurnBody = z.strictObject({
  token: z.string().min(20).max(200),
  // Only the moves that need no further choice. Left out: just report the turn.
  action_type: z.enum(EMAIL_ACTIONS).optional(),
  // In a dilemma year, the answer picked on the email's page. Left out: an answer
  // already given, here or in the game, is kept.
  dilemma_answer: z.enum(DILEMMA_ANSWERS).optional(),
});

const migrateBody = z.strictObject({ region_id: id });

const skillBody = z.strictObject({
  skillId: z.string().min(1).max(64),
  mode: z.enum(LEARN_MODES),
});

interface Refusal {
  status: 400 | 409 | 422;
  code: string;
  message: string;
}

const publicGoal = (goal: GoalView) => ({
  id: goal.goalId,
  description: goal.description,
  type: goal.type,
  progress: goal.progress,
  target: goal.target,
  completed: goal.completedYear !== null,
  completed_year: goal.completedYear,
});

const publicAction = (action: StoredAction) => ({
  action_type: action.actionType,
  label: ACTION_LABELS[action.actionType],
  dilemma_answer: action.dilemmaAnswer,
  target_project_id: action.targetProjectId,
  target_region_id: action.targetRegionId,
  target_skill_id: action.targetSkillId,
  learn_mode: action.learnMode,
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
  const situationFor =
    deps.situation ??
    (async (world: { id: number; year: number }) =>
      turnSituation(
        await loadSituationView(db, { worldId: world.id, year: world.year, resolved: false }),
      ));
  const rulesetFor = deps.ruleset ?? (async () => RULESET_DEFAULTS as Ruleset);
  const skillsFor = deps.skills ?? (() => loadSkillCatalogue(db));

  const availabilityFor = turnAvailability;

  /** True once the year's deadline has passed or the resolver has started on it. */
  const isResolving = (turn: TurnContext, at: Date) =>
    turn.tickRunning || at.getTime() >= deps.yearDeadline(turn.yearStartedAt).getTime();

  // Registered after sign-in has loaded, so the session hook runs for these routes.
  app.after(() => {
    app.get("/api/me/turn", async (request, reply) => {
      const turn = await loadTurn(db, request.user!.id);
      if (!turn) return reply.code(404).send(NO_CHARACTER);

      const at = now();
      const [rules, situation, ruleset, skills, goals, lastYear, warned] = await Promise.all([
        deps.rules(),
        situationFor(turn.world),
        rulesetFor(),
        skillsFor(),
        loadGoalViews(db, turn.character.id),
        // Last year's card: if it was a dilemma, how it came out heads the new year.
        turn.world.year > 1
          ? loadSituationView(db, {
              worldId: turn.world.id,
              year: turn.world.year - 1,
              resolved: true,
            })
          : null,
        loadWarnedEvents(db, turn.world.id),
      ]);
      const held = skills.find((skill) => skill.id === turn.character.skillId);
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
          /** The one skill held. Null with none: basic work of the era. */
          skill: held
            ? { id: held.id, name: held.name, role: held.role, level: turn.character.skillLevel }
            : null,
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
        /** This life's three personal goals. */
        goals: goals.map(publicGoal),
        /**
         * What Learn can be aimed at this year: every skill the era offers, each
         * enabled or disabled with a reason. Gold is taken when the year resolves.
         */
        learn_options: learnOptions(turn, skills, ruleset),
        /** Played for the character if nothing is submitted before the deadline. */
        default_action: turn.character.defaultAction,
        default_action_label: ACTION_LABELS[turn.character.defaultAction],
        /** The caller's own choice for this year, or null. */
        action: turn.action ? publicAction(turn.action) : null,
        situation,
        /** How last year's dilemma came out, now that its split is published. Null if there was none. */
        last_dilemma:
          lastYear?.kind === "dilemma" && lastYear.dilemmaSplit
            ? {
                year: lastYear.year,
                title: lastYear.title,
                options: { a: lastYear.answerA, b: lastYear.answerB },
                split: publicSplit(lastYear.dilemmaSplit),
              }
            : null,
        /**
         * Cataclysms this character's own skill lets them see coming. Empty for
         * anyone without such a skill: nobody else is told anything.
         */
        warnings: warningsFor(turn.character.skillId, turn.world.year, warned).map((warning) => ({
          type: warning.type,
          name: warning.name,
          in_years: warning.inYears,
        })),
        actions: availabilityFor(turn, childhoodYears, ruleset),
        /** The shared projects a Build can go to: those being built in the character's region. */
        build_targets: turn.openProjects,
        /** What this lineage has put into each project. Their own, and nobody else's. */
        contributions: (
          await loadOwnContributions(db, { lineageId: turn.lineageId, worldId: turn.world.id })
        ).map((given) => ({
          project_id: given.projectId,
          labour: given.labour,
          gold: given.gold,
        })),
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

    /** Saves the caller's action for the year, and answers as the routes below do. */
    const submit = async (userId: number, action: ActionInput, reply: FastifyReply) => {
      // Read before the transaction: neither changes while a year is open.
      const { childhoodYears } = await deps.rules();
      const pending = await loadTurn(db, userId);
      if (!pending) return reply.code(404).send(NO_CHARACTER);
      const [situation, ruleset, skills] = await Promise.all([
        situationFor(pending.world),
        rulesetFor(),
        skillsFor(),
      ]);

      const result = await submitAction<Refusal>(db, { userId, action, now }, (turn) => {
        // The year moved on between the two reads above and the lock.
        if (turn.world.id !== pending.world.id || turn.world.year !== pending.world.year) {
          return { status: 409, code: "YEAR_RESOLVING", message: "Year is resolving" };
        }
        if (isResolving(turn, now())) {
          return { status: 409, code: "YEAR_RESOLVING", message: "Year is resolving" };
        }

        const chosen = availabilityFor(turn, childhoodYears, ruleset).find(
          (entry) => entry.action_type === action.actionType,
        )!;
        if (!chosen.enabled) {
          return {
            status: 422,
            // A child who tries to learn gets the same code from either route.
            code: action.actionType === "learn" ? "CHILDHOOD" : "ACTION_UNAVAILABLE",
            message: chosen.reason!,
          };
        }

        if (action.actionType === "learn") {
          if (!action.targetSkillId || !action.learnMode) {
            return {
              status: 422,
              code: "LEARN_NEEDS_SKILL",
              message: "Choose a skill to learn or upgrade",
            };
          }
          // Checked here and again when the year resolves. Nothing is charged now.
          const { check, message } = checkTurnLearn(
            turn,
            skills.find((skill) => skill.id === action.targetSkillId),
            action.learnMode,
            ruleset,
          );
          if (!check.ok) return { status: 422, code: check.error, message: message! };
        } else if (action.targetSkillId || action.learnMode) {
          return {
            status: 422,
            code: "UNEXPECTED_TARGET_SKILL",
            message: "Only Learn takes a skill",
          };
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

        // A Build may name the project it goes to: one being built in the
        // builder's own region. With none named, it goes to the one nearest done.
        if (
          action.actionType === "build" &&
          action.targetProjectId !== null &&
          !turn.openProjects.some((project) => project.id === action.targetProjectId)
        ) {
          return {
            status: 400,
            code: "INVALID_TARGET_PROJECT",
            message: "That project is not being built in your region",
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
            status: 400,
            code: "NO_DILEMMA",
            message: "There is no dilemma to answer this year",
          };
        }
        return null;
      });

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
            /** Set for Learn: what is held until the year resolves. Nothing is charged before then. */
            pending_learn: result.action.targetSkillId
              ? { skill_id: result.action.targetSkillId, mode: result.action.learnMode }
              : null,
          };
      }
    };

    // The daily email's buttons. The token in the email stands in for signing
    // in, for one thing only: choosing that year's move for that player while
    // the year is open. It is read from the body, never the address, so opening
    // a link (as mail scanners do) can never make a move.
    app.post("/api/email/turn", { preHandler: optionalUser }, async (request, reply) => {
      const body = emailTurnBody.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ code: "INVALID_REQUEST", message: "That link is not valid" });
      }
      const sent = await findTurnEmail(db, body.data.token);
      if (!sent) {
        return reply.code(404).send({ code: "UNKNOWN_LINK", message: "That link is not valid" });
      }
      // The year the email was sent for has ended, or its world has.
      const open = await openYear(db);
      if (!open || open.worldId !== sent.worldId || open.year !== sent.year) {
        return reply.code(409).send({
          code: "YEAR_CLOSED",
          message: `Year ${sent.year} has ended. Use your newest email, or open the game.`,
          year: sent.year,
          current_year: open?.year ?? null,
        });
      }
      const pending = await loadTurn(db, sent.userId);
      if (!pending) return reply.code(404).send(NO_CHARACTER);

      const choices = async () => {
        const [{ childhoodYears }, ruleset] = await Promise.all([deps.rules(), rulesetFor()]);
        const offered = new Set<string>(EMAIL_ACTIONS);
        return availabilityFor(pending, childhoodYears, ruleset)
          .filter((entry) => offered.has(entry.action_type))
          .map(({ action_type, label, enabled, reason, food_note }) => ({
            action_type,
            label,
            enabled,
            reason,
            food_note,
          }));
      };
      // The year's card, as the turn screen shows it: the same for everyone, and
      // never anything about how anyone has answered.
      const situation = await situationFor(pending.world);
      // With no action named, only say where things stand: nothing is changed.
      if (!body.data.action_type) {
        return {
          year: sent.year,
          lineage: sent.lineageName,
          action: pending.action ? publicAction(pending.action) : null,
          choices: await choices(),
          situation,
        };
      }
      const saved = await submit(
        sent.userId,
        {
          actionType: body.data.action_type,
          // A move from the email never wipes an answer given earlier.
          dilemmaAnswer: body.data.dilemma_answer ?? pending.action?.dilemmaAnswer ?? null,
          targetProjectId: null,
          targetRegionId: null,
        },
        reply,
      );
      if (reply.sent || reply.statusCode >= 400) return saved;
      return { ...saved, lineage: sent.lineageName, choices: await choices(), situation };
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
      return submit(
        request.user!.id,
        {
          actionType: body.data.action_type,
          dilemmaAnswer: body.data.dilemma_answer ?? null,
          targetProjectId: body.data.target_project_id ?? null,
          targetRegionId: body.data.target_region_id ?? null,
          targetSkillId: body.data.target_skill_id ?? null,
          learnMode: body.data.learn_mode ?? null,
        },
        reply,
      );
    });

    /**
     * POST /api/me/migrate: move to a bordering region when the year resolves.
     * It sets the year's action to Migrate, aimed at that region, exactly as
     * PUT /api/me/action would: a second call, or any other action chosen
     * before the deadline, replaces it. Nobody moves until the year resolves,
     * so nothing public shows the choice.
     */
    app.post("/api/me/migrate", async (request, reply) => {
      const body = migrateBody.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({
          code: "INVALID_MIGRATE_REQUEST",
          message: "Send the region to move to, as region_id.",
        });
      }
      const existing = await loadTurn(db, request.user!.id);
      if (!existing) {
        return reply.code(409).send({
          code: "NOT_LIVING",
          message: "You have no living character. You are waiting to be born.",
        });
      }
      const target = body.data.region_id;
      if (target === existing.character.region.id) {
        return reply.code(400).send({
          code: "ALREADY_THERE",
          message: "You already live there.",
        });
      }
      if (!existing.otherRegions.some((region) => region.id === target)) {
        return reply.code(400).send({
          code: "INVALID_TARGET_REGION",
          message: "You can only move to a discovered region that borders your own.",
        });
      }
      return submit(
        request.user!.id,
        {
          actionType: "migrate",
          // The answer to this year's dilemma, if one was given, is kept.
          dilemmaAnswer: existing.action?.dilemmaAnswer ?? null,
          targetProjectId: null,
          targetRegionId: target,
        },
        reply,
      );
    });

    /**
     * POST /api/me/skill: spend this year learning a skill, or upgrading the one
     * held. It sets the year's action to Learn, aimed at that skill. The gold is
     * taken and the skill changes when the year resolves, so pressing twice, or
     * changing to another action before the deadline, costs nothing.
     */
    app.post("/api/me/skill", async (request, reply) => {
      const body = skillBody.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({
          code: "INVALID_SKILL_REQUEST",
          message: "Send a skillId and a mode of learn or upgrade.",
        });
      }
      const existing = await loadTurn(db, request.user!.id);
      if (!existing) {
        return reply.code(409).send({
          code: "NOT_LIVING",
          message: "You have no living character. You are waiting to be born.",
        });
      }
      return submit(
        request.user!.id,
        {
          actionType: "learn",
          // The answer to this year's dilemma, if one was given, is kept.
          dilemmaAnswer: existing.action?.dilemmaAnswer ?? null,
          targetProjectId: null,
          targetRegionId: null,
          targetSkillId: body.data.skillId,
          learnMode: body.data.mode,
        },
        reply,
      );
    });
  });
}
