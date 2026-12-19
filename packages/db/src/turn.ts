import { openProjectsIn } from "./projects";
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { Database, Executor } from "./client";
import {
  type ActionType,
  type DilemmaAnswer,
  actions,
  characters,
  lineages,
  regionLinks,
  regions,
  tickRuns,
  worlds,
  yearResults,
} from "./schema";

/**
 * Data access for a player's turn: what they need to see, and saving the one
 * action they choose for the year.
 *
 * An action is private. Nothing here reads another character's action, and
 * nothing counts actions across characters.
 */

export interface StoredAction {
  actionType: ActionType;
  dilemmaAnswer: DilemmaAnswer | null;
  targetProjectId: number | null;
  targetRegionId: number | null;
  /** What a Learn action is aimed at. Both null for every other action. */
  targetSkillId: string | null;
  learnMode: "learn" | "upgrade" | null;
  submittedAt: Date;
  updatedAt: Date;
}

/** Everything about one player's current turn. */
export interface TurnContext {
  character: {
    id: number;
    bornYear: number;
    gold: number;
    missedTurns: number;
    defaultAction: ActionType;
    /** First year the character may learn. Null on characters older than the column. */
    learnFromYear: number | null;
    /** True once the player has dismissed the first-life briefing. */
    briefingSeen: boolean;
    region: { id: number; name: string };
    /** The one skill held, by catalogue id, and its level. Null and 0 with none. */
    skillId: string | null;
    skillLevel: number;
  };
  lineage: { name: string };
  world: { id: number; year: number; era: number };
  /** When the current year began: when the year before it was resolved, or the world started. */
  yearStartedAt: Date;
  /** True while the resolver is working on the current year. */
  tickRunning: boolean;
  /** The discovered regions that border the one the character lives in: where they can migrate. */
  otherRegions: { id: number; name: string }[];
  /** The character's own action for the current year, if they have submitted one. */
  action: StoredAction | null;
  /** Shared projects being built in the character's region: what a Build can go to. */
  openProjects: { id: number; type: string; name: string }[];
  lineageId: number;
}

const actionColumns = {
  actionType: actions.actionType,
  dilemmaAnswer: actions.dilemmaAnswer,
  targetProjectId: actions.targetProjectId,
  targetRegionId: actions.targetRegionId,
  targetSkillId: actions.targetSkillId,
  learnMode: actions.learnMode,
  submittedAt: actions.submittedAt,
  updatedAt: actions.updatedAt,
};

async function readTurn(
  executor: Executor,
  userId: number,
  lockWorld: boolean,
): Promise<TurnContext | null> {
  const [found] = await executor
    .select({
      id: characters.id,
      worldId: characters.worldId,
      bornYear: characters.bornYear,
      gold: characters.gold,
      missedTurns: characters.missedTurns,
      defaultAction: characters.defaultAction,
      learnFromYear: characters.learnFromYear,
      briefingSeen: characters.briefingSeen,
      skillId: characters.skillId,
      skillLevel: characters.skillLevel,
      lineageName: lineages.name,
      lineageId: lineages.id,
      regionId: regions.id,
      regionName: regions.name,
    })
    .from(characters)
    .innerJoin(lineages, eq(lineages.id, characters.lineageId))
    .innerJoin(regions, eq(regions.id, characters.regionId))
    .where(and(eq(lineages.userId, userId), isNull(characters.diedYear)))
    .limit(1);
  if (!found) return null;

  // Read the world after the character and, when saving, lock it: the year
  // cannot start resolving, or move on, until this transaction ends.
  const worldQuery = executor
    .select({
      id: worlds.id,
      year: worlds.currentYear,
      era: worlds.era,
      startedAt: worlds.startedAt,
    })
    .from(worlds)
    .where(and(eq(worlds.id, found.worldId), eq(worlds.status, "active")))
    .limit(1);
  const [world] = await (lockWorld ? worldQuery.for("share") : worldQuery);
  if (!world) return null;

  const [lastResult] = await executor
    .select({ resolvedAt: yearResults.resolvedAt })
    .from(yearResults)
    .where(eq(yearResults.worldId, world.id))
    .orderBy(desc(yearResults.year))
    .limit(1);

  const [running] = await executor
    .select({ id: tickRuns.id })
    .from(tickRuns)
    .where(
      and(
        eq(tickRuns.worldId, world.id),
        eq(tickRuns.year, world.year),
        eq(tickRuns.status, "running"),
      ),
    )
    .limit(1);

  const otherRegions = await executor
    .select({ id: regions.id, name: regions.name })
    .from(regions)
    .where(
      and(
        eq(regions.worldId, world.id),
        eq(regions.discovered, true),
        ne(regions.id, found.regionId),
        // Only the neighbours: a character moves along a border, one region a year.
        sql`exists (
          select 1 from ${regionLinks}
          where (${regionLinks.regionAId} = ${regions.id} and ${regionLinks.regionBId} = ${found.regionId})
             or (${regionLinks.regionBId} = ${regions.id} and ${regionLinks.regionAId} = ${found.regionId})
        )`,
      ),
    )
    .orderBy(regions.id);

  const openProjects = await openProjectsIn(executor, {
    worldId: world.id,
    regionId: found.regionId,
  });

  const [action] = await executor
    .select(actionColumns)
    .from(actions)
    .where(and(eq(actions.characterId, found.id), eq(actions.year, world.year)))
    .limit(1);

  return {
    character: {
      id: found.id,
      bornYear: found.bornYear,
      gold: found.gold,
      missedTurns: found.missedTurns,
      defaultAction: found.defaultAction,
      learnFromYear: found.learnFromYear,
      briefingSeen: found.briefingSeen,
      region: { id: found.regionId, name: found.regionName },
      skillId: found.skillId,
      skillLevel: found.skillLevel,
    },
    lineage: { name: found.lineageName },
    world: { id: world.id, year: world.year, era: world.era },
    yearStartedAt: lastResult?.resolvedAt ?? world.startedAt,
    tickRunning: !!running,
    otherRegions,
    action: action ?? null,
    openProjects,
    lineageId: found.lineageId,
  };
}

/** The current turn of a user's living character, or null if they have none. */
export function loadTurn(db: Database, userId: number): Promise<TurnContext | null> {
  return readTurn(db, userId, false);
}

export interface ActionInput {
  actionType: ActionType;
  dilemmaAnswer: DilemmaAnswer | null;
  targetProjectId: number | null;
  targetRegionId: number | null;
  /** Left out, both are stored as null: only Learn takes them. */
  targetSkillId?: string | null;
  learnMode?: "learn" | "upgrade" | null;
}

export type SubmitActionResult<Refusal> =
  | { status: "saved"; turn: TurnContext; action: StoredAction }
  /** `check` refused the action. Nothing was changed. */
  | { status: "refused"; refusal: Refusal }
  /** The user has no living character. */
  | { status: "no_character" };

class Rollback<T> extends Error {
  constructor(readonly result: T) {
    super("rollback");
  }
}

/**
 * Saves a character's action for the current year, replacing any earlier one,
 * and clears their missed-turn count. One transaction: either both happen or
 * neither does.
 *
 * `check` decides whether the action is allowed. It is called inside the
 * transaction, with the world's row locked, so what it sees cannot change
 * before the action is saved. Return null to allow, or a refusal to reject.
 */
export async function submitAction<Refusal>(
  db: Database,
  input: { userId: number; action: ActionInput; now: () => Date },
  check: (turn: TurnContext) => Refusal | null,
): Promise<SubmitActionResult<Refusal>> {
  try {
    return await db.transaction(async (tx) => {
      const turn = await readTurn(tx, input.userId, true);
      if (!turn) return { status: "no_character" as const };

      const refusal = check(turn);
      if (refusal !== null) return { status: "refused" as const, refusal };

      const at = input.now();
      const chosen = {
        ...input.action,
        targetSkillId: input.action.targetSkillId ?? null,
        learnMode: input.action.learnMode ?? null,
      };

      // Submitting anything at all clears the missed-turn count, here and now,
      // not when the year resolves.
      const cleared = await tx
        .update(characters)
        .set({ missedTurns: 0, lastActionYear: turn.world.year })
        .where(and(eq(characters.id, turn.character.id), isNull(characters.diedYear)))
        .returning({ id: characters.id });
      if (cleared.length === 0) {
        throw new Rollback<SubmitActionResult<Refusal>>({ status: "no_character" });
      }

      // One row per character per year: the unique rule turns a second
      // submission, even a simultaneous one, into an update of the first.
      const [action] = await tx
        .insert(actions)
        .values({
          characterId: turn.character.id,
          year: turn.world.year,
          ...chosen,
          submittedAt: at,
          updatedAt: at,
        })
        .onConflictDoUpdate({
          target: [actions.characterId, actions.year],
          set: { ...chosen, updatedAt: at },
        })
        .returning(actionColumns);

      return {
        status: "saved" as const,
        turn: { ...turn, character: { ...turn.character, missedTurns: 0 }, action: action! },
        action: action!,
      };
    });
  } catch (error) {
    if (error instanceof Rollback) return error.result as SubmitActionResult<Refusal>;
    throw error;
  }
}

/**
 * Records that a user's living character has seen the first-life briefing.
 * Resolves false if they have no living character.
 */
export async function markBriefingSeen(db: Database, userId: number): Promise<boolean> {
  const updated = await db
    .update(characters)
    .set({ briefingSeen: true })
    .where(
      and(
        isNull(characters.diedYear),
        inArray(
          characters.lineageId,
          db.select({ id: lineages.id }).from(lineages).where(eq(lineages.userId, userId)),
        ),
      ),
    )
    .returning({ id: characters.id });
  return updated.length > 0;
}
