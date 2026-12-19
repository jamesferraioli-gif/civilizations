import { archiveWorld, writeChronicleForYear } from "./chronicle";
import { loadYearProjects, saveYearProjects } from "./projects";
import {
  type PoliticsState,
  type YearBirth,
  type YearCharacter,
  type YearRegion,
  type YearState,
  type YearStepName,
  buildFinalRecord,
  checkExtinction,
  initialPolitics,
  populationCap,
  seedHomeland,
  worldScale,
  projectBirthYears,
  rngFor,
} from "@civ/rules";
import { type DilemmaSplit, applyConditionEffects, conditionSummary } from "@civ/rules";
import { loadModifiers, loadYearSituation, saveDilemmaSplit, saveModifiers } from "./situations";
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { countLineages } from "./bots";
import { loadQueueLine } from "./queue-order";
import { resolvePredictions } from "./predictions";
import type { Database, Executor, Transaction } from "./client";
import { loadEraTable, loadGoalCatalogue, loadSkillCatalogue } from "./catalogue";
import {
  drawGoalsForNewborns,
  loadCharacterGoals,
  loadLearnedBefore,
  saveProgress,
} from "./progress";
import { type ActiveRuleset, stampYearSummary } from "./ruleset";
import { loadRecentLiving, peakLiving } from "./world";
import {
  type ActionType,
  actions,
  attritionEvents,
  cataclysms,
  windfalls,
  characters,
  lineages,
  predictions,
  queueEntries,
  regionLinks,
  regions,
  tickRuns,
  worlds,
  yearResults,
} from "./schema";

/**
 * Data access for resolving a year: finding worlds that are due, keeping the
 * tick_runs record, loading a world's state and saving the result.
 *
 * The resolver in apps/worker decides the order these are called in.
 */

/** Postgres channel on which a resolved year is announced. */
export const YEAR_RESOLVED_CHANNEL = "year_resolved";

/** What is announced when a year has been resolved and committed. */
export interface YearResolvedEvent {
  worldId: number;
  /** The year that was resolved. */
  year: number;
  /** The year now open for actions. 1 when the world ended and a new one began. */
  nextYear: number;
  /** True when the resolved year was the world's last. */
  worldEnded?: boolean;
}

/** How long one step took. */
export interface StepTiming {
  step: YearStepName;
  ms: number;
}

export interface ActiveWorld {
  id: number;
  number: number;
  year: number;
  /** When the current year began: when the year before it was resolved, or the world started. */
  yearStartedAt: Date;
}

/** Every active world, with when its current year began. */
export async function listActiveWorlds(db: Executor): Promise<ActiveWorld[]> {
  const rows = await db
    .select({
      id: worlds.id,
      number: worlds.number,
      year: worlds.currentYear,
      startedAt: worlds.startedAt,
    })
    .from(worlds)
    .where(eq(worlds.status, "active"))
    .orderBy(worlds.id);

  const result: ActiveWorld[] = [];
  for (const row of rows) {
    const [last] = await db
      .select({ resolvedAt: yearResults.resolvedAt })
      .from(yearResults)
      .where(eq(yearResults.worldId, row.id))
      .orderBy(desc(yearResults.year))
      .limit(1);
    result.push({
      id: row.id,
      number: row.number,
      year: row.year,
      yearStartedAt: last?.resolvedAt ?? row.startedAt,
    });
  }
  return result;
}

/** A world's row, as the resolver needs it. */
export interface OpenWorld {
  id: number;
  number: number;
  year: number;
  era: number;
  seed: number;
  knowledge: number;
  stability: number;
  lastCataclysmYear: number | null;
  outputMultiplier: number;
  outputPenaltyUntilYear: number | null;
  /** Null for a world whose politics have not been recorded yet. */
  politics: PoliticsState | null;
  /** The people the world was sized for. Null for one of the ordinary size. */
  sizedFor: number | null;
  eraStartedYear: number | null;
  transitionStartYear: number | null;
  transitionEra: number | null;
  transitionSyncScore: number | null;
  yearsBelowFloor: number;
  regressionCount: number;
  highestEraReached: number;
  accumulatedIndustry: number;
  /** Cataclysms due in the next few years, as last forecast. Private. */
  warnedEvents: { year: number; type: string; tier: string }[];
}

export type YearStanding =
  /** The world is active and this is its current, unresolved year. */
  | { status: "open"; world: OpenWorld }
  /** The year has already been resolved. */
  | { status: "resolved" }
  /** The world has not reached this year yet. */
  | { status: "not_reached"; currentYear: number }
  /** There is no such active world. */
  | { status: "no_world" };

/**
 * Locks a world's row for the rest of the transaction and says where the given
 * year stands. While the lock is held nobody can submit an action for the
 * world, and no other resolver can get past this point.
 */
export async function lockWorldForYear(
  tx: Transaction,
  worldId: number,
  year: number,
): Promise<YearStanding> {
  const [world] = await tx
    .select({
      id: worlds.id,
      status: worlds.status,
      year: worlds.currentYear,
      era: worlds.era,
      seed: worlds.seed,
      number: worlds.number,
      knowledge: worlds.knowledge,
      stability: worlds.stability,
      lastCataclysmYear: worlds.lastCataclysmYear,
      outputMultiplier: worlds.outputMultiplier,
      outputPenaltyUntilYear: worlds.outputPenaltyUntilYear,
      politics: worlds.politics,
      sizedFor: worlds.sizedFor,
      eraStartedYear: worlds.eraStartedYear,
      transitionStartYear: worlds.transitionStartYear,
      transitionEra: worlds.transitionEra,
      transitionSyncScore: worlds.transitionSyncScore,
      yearsBelowFloor: worlds.yearsBelowFloor,
      regressionCount: worlds.regressionCount,
      highestEraReached: worlds.highestEraReached,
      accumulatedIndustry: worlds.accumulatedIndustry,
      warnedEvents: worlds.warnedEvents,
    })
    .from(worlds)
    .where(eq(worlds.id, worldId))
    .for("update");
  if (!world || world.status !== "active") return { status: "no_world" };
  if (world.year > year) return { status: "resolved" };
  if (world.year < year) return { status: "not_reached", currentYear: world.year };

  const [result] = await tx
    .select({ id: yearResults.id })
    .from(yearResults)
    .where(and(eq(yearResults.worldId, worldId), eq(yearResults.year, year)))
    .limit(1);
  if (result) return { status: "resolved" };

  const { status: _status, ...open } = world;
  return { status: "open", world: open };
}

/**
 * Takes the per-world resolver lock for the rest of the transaction. A second
 * resolver for the same world waits here until the first has committed or
 * rolled back.
 */
export async function takeResolverLock(tx: Transaction, worldId: number): Promise<void> {
  // Two-key form: a fixed namespace for this purpose, then the world.
  await tx.execute(sql`select pg_advisory_xact_lock(${RESOLVER_LOCK_NAMESPACE}, ${worldId})`);
}
const RESOLVER_LOCK_NAMESPACE = 7001;

/**
 * Records that a year is being resolved: creates its tick_runs row, or resets
 * one left by a failed or interrupted run. Never touches a finished row.
 */
export async function markTickRunning(
  tx: Transaction,
  input: { worldId: number; year: number; now: Date },
): Promise<void> {
  await tx
    .insert(tickRuns)
    .values({ worldId: input.worldId, year: input.year, status: "running", startedAt: input.now })
    .onConflictDoUpdate({
      target: [tickRuns.worldId, tickRuns.year],
      set: { status: "running", startedAt: input.now, finishedAt: null, error: null, steps: null },
      setWhere: ne(tickRuns.status, "finished"),
    });
}

export async function markTickFinished(
  tx: Transaction,
  input: { worldId: number; year: number; now: Date; steps: StepTiming[] },
): Promise<void> {
  await tx
    .update(tickRuns)
    .set({ status: "finished", finishedAt: input.now, error: null, steps: input.steps })
    .where(and(eq(tickRuns.worldId, input.worldId), eq(tickRuns.year, input.year)));
}

/** Records a failed run. Only a row still marked running is changed. */
export async function markTickFailed(
  db: Executor,
  input: { worldId: number; year: number; now: Date; error: string; steps: StepTiming[] },
): Promise<void> {
  await db
    .update(tickRuns)
    .set({ status: "failed", finishedAt: input.now, error: input.error, steps: input.steps })
    .where(
      and(
        eq(tickRuns.worldId, input.worldId),
        eq(tickRuns.year, input.year),
        eq(tickRuns.status, "running"),
      ),
    );
}

export async function findTickRun(db: Executor, worldId: number, year: number) {
  const [row] = await db
    .select()
    .from(tickRuns)
    .where(and(eq(tickRuns.worldId, worldId), eq(tickRuns.year, year)))
    .limit(1);
  return row ?? null;
}

/**
 * Loads a world's state at the start of a year's resolution.
 *
 * A living character with no action for the year plays their default action,
 * and the year counts as a missed turn for them. A character who submitted is
 * taken exactly as they are.
 */
export async function loadYearState(tx: Transaction, world: OpenWorld): Promise<YearState> {
  const characterRows = await tx
    .select({
      id: characters.id,
      lineageId: characters.lineageId,
      regionId: characters.regionId,
      bornYear: characters.bornYear,
      gold: characters.gold,
      missedTurns: characters.missedTurns,
      defaultAction: characters.defaultAction,
      learnFromYear: characters.learnFromYear,
      skillId: characters.skillId,
      skillLevel: characters.skillLevel,
      skillSinceYear: characters.skillSinceYear,
      actionType: actions.actionType,
      dilemmaAnswer: actions.dilemmaAnswer,
      targetRegionId: actions.targetRegionId,
      targetProjectId: actions.targetProjectId,
      targetSkillId: actions.targetSkillId,
      learnMode: actions.learnMode,
      submittedAt: actions.submittedAt,
    })
    .from(characters)
    .leftJoin(actions, and(eq(actions.characterId, characters.id), eq(actions.year, world.year)))
    .where(and(eq(characters.worldId, world.id), isNull(characters.diedYear)))
    .orderBy(characters.id);

  const regionRows: YearRegion[] = await tx
    .select({
      id: regions.id,
      name: regions.name,
      terrain: regions.terrain,
      capacity: regions.capacity,
      discovered: regions.discovered,
      foodReserve: regions.foodReserve,
      mapX: regions.mapX,
      mapY: regions.mapY,
    })
    .from(regions)
    .where(eq(regions.worldId, world.id))
    .orderBy(regions.id);

  // The line: humans before computer-run lineages, then first in, first out.
  // Foresight earned by right guesses moves its holder up; with none it is first in, first out.
  const queue = (await loadQueueLine(tx, world.id)).map((place) => ({
    lineageId: place.lineageId,
  }));

  // This year's card, drawn when the year before resolved, and what past years left behind.
  const situation = await loadYearSituation(tx, world.id, world.year);
  const modifiers = await loadModifiers(tx, world.id, world.year);
  const projectList = await loadYearProjects(tx, world.id);
  const conditions = applyConditionEffects(
    situation?.kind === "condition" ? situation.effect : null,
  );

  const peak = await peakLiving(tx, world.id);
  const recentLiving = await loadRecentLiving(tx, world.id);
  const [eraTable, skillCatalogue, goalCatalogue, learnedBefore, goalsByCharacter] = [
    await loadEraTable(tx),
    await loadSkillCatalogue(tx),
    await loadGoalCatalogue(tx),
    await loadLearnedBefore(tx, world.id),
    await loadCharacterGoals(
      tx,
      characterRows.map((row) => row.id),
    ),
  ];
  return {
    world: {
      id: world.id,
      year: world.year,
      era: world.era,
      seed: world.seed,
      knowledge: world.knowledge,
      stability: world.stability,
      lastCataclysmYear: world.lastCataclysmYear,
      outputMultiplier: world.outputMultiplier,
      outputPenaltyUntilYear: world.outputPenaltyUntilYear,
      eraStartedYear: world.eraStartedYear,
      peakLiving: peak,
      learnedBefore,
      // A world from before politics starts in the structure its era begins with.
      politics: world.politics ?? initialPolitics(world.era, world.year),
      sizedFor: world.sizedFor,
      transition:
        world.transitionStartYear !== null && world.transitionEra !== null
          ? {
              startYear: world.transitionStartYear,
              era: world.transitionEra,
              syncScore: world.transitionSyncScore ?? 0,
            }
          : null,
      yearsBelowFloor: world.yearsBelowFloor,
      regressionCount: world.regressionCount,
      highestEra: Math.max(world.highestEraReached, world.era),
      accumulatedIndustry: world.accumulatedIndustry,
      recentLiving,
      warnedEvents: world.warnedEvents,
    },
    eras: eraTable,
    skills: skillCatalogue,
    goalCatalogue,
    conditions: {
      foodMultiplier: conditions.foodOutput,
      workMultiplier: conditions.workOutput,
      discoveryMultiplier: conditions.exploreChance,
      restRiskMultiplier: conditions.restRisk,
    },
    situation: situation
      ? {
          id: situation.id,
          key: situation.key,
          kind: situation.kind,
          title: situation.title,
          ...(situation.answerA !== null && situation.answerB !== null
            ? { answers: { a: situation.answerA, b: situation.answerB } }
            : {}),
          ...(situation.effect.dilemmaEffect
            ? { dilemmaEffect: situation.effect.dilemmaEffect }
            : {}),
        }
      : null,
    // So the political scales can read which answer was for the common good,
    // before the dilemma itself has been resolved.
    dilemma:
      situation?.kind === "dilemma" && situation.effect.dilemmaEffect
        ? { commonGood: situation.effect.dilemmaEffect.commonGood, carried: null }
        : null,
    modifiers,
    regionLinks: await loadRegionLinks(tx, world.id),
    projectList,
    projects: { open: projectList.filter((project) => project.state === "open").length },
    regions: regionRows,
    characters: characterRows.map((row): YearCharacter => {
      const submitted = row.actionType !== null;
      return {
        id: row.id,
        lineageId: row.lineageId,
        regionId: row.regionId,
        bornYear: row.bornYear,
        gold: row.gold,
        // Only a real submission clears the count. The default action played for
        // a missed turn never does, or neglect would never build up.
        missedTurns: submitted ? 0 : row.missedTurns + 1,
        action: row.actionType ?? row.defaultAction,
        submitted,
        dilemmaAnswer: row.dilemmaAnswer,
        targetRegionId: row.targetRegionId,
        targetProjectId: row.targetProjectId,
        skillId: row.skillId,
        skillLevel: row.skillLevel,
        skillSinceYear: row.skillSinceYear,
        // Rows older than the column have no stored year; they are long past childhood.
        learnFromYear: row.learnFromYear ?? row.bornYear,
        learn:
          row.targetSkillId !== null && row.learnMode !== null
            ? { skillId: row.targetSkillId, mode: row.learnMode }
            : null,
        submittedAt: row.submittedAt ? row.submittedAt.getTime() : null,
        goals: goalsByCharacter.get(row.id) ?? [],
        alive: true,
        causeOfDeath: null,
      };
    }),
    queue,
    births: [],
    summary: {},
  };
}

export interface SavedYear {
  deaths: number;
  births: number;
  livingAtStart: number;
  livingAtEnd: number;
  summary: Record<string, unknown>;
  /** Set when the year killed everyone: the world ended and this one began. */
  newWorld: { id: number; number: number } | null;
}

/**
 * Saves a resolved year: deaths, gold, missed turns, regions, births, the
 * year's public result, and the world moving on to the next year. Everything
 * goes through the caller's transaction, so it is all saved or none of it is.
 */
export async function saveYear(
  tx: Transaction,
  input: {
    /** The state as loaded. Only what differs from it is written. */
    before: YearState;
    after: YearState;
    ruleset: ActiveRuleset;
    /** Played by a newborn when their player submits nothing. */
    defaultAction: ActionType;
    /** Extra entries for the year's public result. */
    extraSummary?: Record<string, unknown>;
    now: Date;
  },
): Promise<SavedYear> {
  const { before, after } = input;
  const { id: worldId, year } = before.world;
  const original = new Map(before.characters.map((character) => [character.id, character]));

  // The stored count, not the loaded one: loading already added this year's miss.
  const stored = await tx
    .select({ id: characters.id, missedTurns: characters.missedTurns })
    .from(characters)
    .where(and(eq(characters.worldId, worldId), isNull(characters.diedYear)));
  const storedMissed = new Map(stored.map((row) => [row.id, row.missedTurns]));

  let deaths = 0;
  const causes: Record<string, number> = {};
  const deadLineages: number[] = [];
  for (const character of after.characters) {
    const was = original.get(character.id);
    if (!was) throw new Error(`Step output contains unknown character ${character.id}`);

    const changes: Partial<typeof characters.$inferInsert> = {};
    if (character.gold !== was.gold) changes.gold = character.gold;
    if (character.missedTurns !== storedMissed.get(character.id)) {
      changes.missedTurns = character.missedTurns;
    }
    if (character.regionId !== was.regionId) changes.regionId = character.regionId;
    if ((character.skillId ?? null) !== (was.skillId ?? null)) {
      changes.skillId = character.skillId ?? null;
    }
    if ((character.skillLevel ?? 0) !== (was.skillLevel ?? 0)) {
      changes.skillLevel = character.skillLevel ?? 0;
    }
    if ((character.skillSinceYear ?? null) !== (was.skillSinceYear ?? null)) {
      changes.skillSinceYear = character.skillSinceYear ?? null;
    }
    if (!character.alive) {
      // Nothing carries past death: the gold is destroyed and the skill is lost.
      changes.gold = 0;
      changes.skillId = null;
      changes.skillLevel = 0;
      changes.skillSinceYear = null;
      deaths++;
      const cause = character.causeOfDeath ?? "unknown";
      causes[cause] = (causes[cause] ?? 0) + 1;
      changes.diedYear = year;
      changes.causeOfDeath = cause;
      deadLineages.push(character.lineageId);
    }
    if (Object.keys(changes).length > 0) {
      await tx.update(characters).set(changes).where(eq(characters.id, character.id));
    }
  }

  const regionsBefore = new Map(before.regions.map((region) => [region.id, region]));
  for (const region of after.regions) {
    const was = regionsBefore.get(region.id);
    if (!was) throw new Error(`Step output contains unknown region ${region.id}`);
    if (
      region.foodReserve !== was.foodReserve ||
      region.discovered !== was.discovered ||
      region.capacity !== was.capacity
    ) {
      await tx
        .update(regions)
        .set({
          foodReserve: region.foodReserve,
          discovered: region.discovered,
          capacity: region.capacity,
        })
        .where(eq(regions.id, region.id));
    }
  }

  // Everyone who began the year is dead: the world is over. Those who would have
  // been born this year are not; they wait for the next world with everyone else.
  const extinct = checkExtinction(after);
  const births: readonly YearBirth[] = extinct ? [] : after.births;

  // Births: the lineage leaves the queue and starts a new life with nothing.
  if (births.length > 0) {
    const bornLineages = births.map((birth) => birth.lineageId);
    const newborns = await tx
      .insert(characters)
      .values(
        births.map((birth) => ({
          lineageId: birth.lineageId,
          worldId,
          regionId: birth.regionId,
          bornYear: year,
          learnFromYear: year + input.ruleset.ruleset.births.childhoodYears,
          gold: 0,
          defaultAction: input.defaultAction,
          createdAt: input.now,
        })),
      )
      .returning({ id: characters.id, lineageId: characters.lineageId });
    await drawGoalsForNewborns(tx, {
      seed: before.world.seed,
      year,
      era: after.world.era,
      newborns,
      catalogue: after.goalCatalogue ?? [],
    });
    await tx
      .delete(queueEntries)
      .where(and(eq(queueEntries.worldId, worldId), inArray(queueEntries.lineageId, bornLineages)));
    await tx
      .update(lineages)
      .set({ lives: sql`${lineages.lives} + 1` })
      .where(inArray(lineages.id, bornLineages));
  }

  // Deaths: the lineage goes to the back of the same queue, joining now. It
  // never gets its old place back.
  if (deadLineages.length > 0) {
    await tx
      .insert(queueEntries)
      .values(deadLineages.map((lineageId) => ({ lineageId, worldId, joinedAt: input.now })));
    // Nobody whose account was deleted while this year was being worked out comes back.
    await tx.execute(sql`
      delete from queue_entries
      where world_id = ${worldId}
        and lineage_id in (select id from lineages where retired_at is not null)
    `);
  }

  // Gold entries, goal progress, lineage records and titles.
  const progress = await saveProgress(tx, { before, after, ruleset: input.ruleset.ruleset });

  const livingAtStart = before.characters.length;
  const livingAtEnd = livingAtStart - deaths + births.length;
  // The furthest era is the highest any year reached, which a world that has
  // fallen back may no longer be in. Each year's result records its era.
  let finalRecord: ReturnType<typeof buildFinalRecord> | null = null;
  if (extinct) {
    const [reached] = await tx
      .select({ era: sql<number | null>`max((${yearResults.summary}->>'era')::int)` })
      .from(yearResults)
      .where(eq(yearResults.worldId, worldId));
    finalRecord = buildFinalRecord({
      year,
      furthestEra: Math.max(reached?.era ?? 0, before.world.era, after.world.era),
      deathsByCause: causes,
      lastPopulation: livingAtStart,
      knowledge: Math.round(after.world.knowledge),
    });
  }
  const body: Record<string, unknown> = {
    ...after.summary,
    ...input.extraSummary,
    era: after.world.era,
    // The card the year was lived under: public since the year opened.
    ...(after.situation
      ? {
          situation: {
            id: after.situation.id,
            kind: after.situation.kind,
            title: after.situation.title ?? null,
            ...(after.situation.kind === "condition"
              ? {
                  effects: conditionSummary({
                    foodMult: after.conditions?.foodMultiplier,
                    workMult: after.conditions?.workMultiplier,
                    exploreChanceMult: after.conditions?.discoveryMultiplier,
                    restRiskMult: after.conditions?.restRiskMultiplier,
                  }),
                }
              : {}),
          },
        }
      : {}),
    population: { start: livingAtStart, deaths, births: births.length, end: livingAtEnd },
    // Who discovered what: public, for the chronicle to name.
    discoveries: (after.discoveries ?? []).map(({ lineageId, kind }) => ({ lineageId, kind })),
    titlesEarned: progress.titlesEarned,
    deathsByCause: causes,
    ...(finalRecord ? { worldEnded: finalRecord } : {}),
  };
  const summary: Record<string, unknown> = { ...stampYearSummary(body, input.ruleset) };

  await tx.insert(yearResults).values({ worldId, year, summary, resolvedAt: input.now });

  const worldState = {
    era: after.world.era,
    knowledge: Math.round(after.world.knowledge),
    stability: after.world.stability,
    lastCataclysmYear: after.world.lastCataclysmYear,
    outputMultiplier: after.world.outputMultiplier,
    outputPenaltyUntilYear: after.world.outputPenaltyUntilYear,
    politics: after.world.politics ?? null,
    eraStartedYear: after.world.eraStartedYear ?? null,
    transitionStartYear: after.world.transition?.startYear ?? null,
    transitionEra: after.world.transition?.era ?? null,
    transitionSyncScore: after.world.transition?.syncScore ?? null,
    yearsBelowFloor: after.world.yearsBelowFloor ?? 0,
    regressionCount: after.world.regressionCount ?? 0,
    floorStatus: (after.world.yearsBelowFloor ?? 0) > 0 ? ("below" as const) : ("above" as const),
    highestEraReached: Math.max(after.world.highestEra ?? 1, after.world.era),
    accumulatedIndustry: after.world.accumulatedIndustry ?? 0,
    warnedEvents: [...(after.world.warnedEvents ?? [])],
  };

  // Attrition comes before a cataclysm in the year, and is saved first.
  if (after.attrition) {
    const { triggers, expectedToll, luck, finalToll, factors } = after.attrition;
    await tx
      .insert(attritionEvents)
      .values({ worldId, year, triggers, expectedToll, luck, finalToll, factors });
  }
  if (after.cataclysm) {
    await tx.insert(cataclysms).values({ worldId, year, ...after.cataclysm });
  }
  if (after.windfall) {
    await tx
      .insert(windfalls)
      .values({ worldId, year, type: after.windfall.type, endsYear: after.windfall.endsYear })
      .onConflictDoNothing();
  }
  // Regions found this year, with their borders. One for a place on the map: a
  // year run again finds the name already taken and adds nothing.
  for (const found of after.newRegions ?? []) {
    const [made] = await tx
      .insert(regions)
      .values({
        worldId,
        name: found.name,
        terrain: found.terrain,
        capacity: found.capacity,
        discovered: true,
        discoveredYear: year,
        mapX: found.mapX,
        mapY: found.mapY,
      })
      .onConflictDoNothing()
      .returning({ id: regions.id });
    if (!made) continue;
    const pairs = found.linkedRegionIds.map((other) => ({
      regionAId: Math.min(other, made.id),
      regionBId: Math.max(other, made.id),
    }));
    if (pairs.length > 0) await tx.insert(regionLinks).values(pairs).onConflictDoNothing();
  }
  // Shared projects: opened, built on, finished, decayed or destroyed this year.
  await saveYearProjects(tx, {
    worldId,
    year,
    projects: after.projectList ?? [],
    labour: after.projectLabour ?? [],
  });
  // The year becomes history: its chronicle entries and any monument, written
  // here so a year is never published without them.
  await writeChronicleForYear(tx, { before, after, ruleset: input.ruleset.ruleset });
  // Guesses made from the line that this year settles, and the foresight they earn.
  // It takes effect from next year's births: this year's line was read before the year ran.
  await resolvePredictions(tx, { worldId, year, ruleset: input.ruleset.ruleset });
  // Whatever this year left behind for the years to come.
  await saveModifiers(tx, { worldId, year, modifiers: after.modifiers ?? [] });
  // How the year's dilemma came out, now that it is over.
  const split = after.summary.dilemma as (DilemmaSplit & Record<string, unknown>) | undefined;
  if (split) {
    const { counts, shares, carried, commonGood, commonGoodCarried, goldPaid } = split;
    await saveDilemmaSplit(tx, {
      worldId,
      year,
      split: {
        counts,
        shares,
        carried,
        commonGood,
        commonGoodCarried,
        goldPaid: goldPaid ?? false,
      },
    });
  }

  let newWorld: SavedYear["newWorld"] = null;

  if (finalRecord) {
    // The world stays on its last year, closed, with its final record.
    await tx
      .update(worlds)
      .set({ ...worldState, status: "ended", endedAt: input.now, finalRecord })
      .where(eq(worlds.id, worldId));
    // Archived in the same transaction that closes it: never one without the other.
    await archiveWorld(tx, { worldId, record: finalRecord, ruleset: input.ruleset.ruleset });
    newWorld = await openNextWorld(tx, {
      endedWorldId: worldId,
      endedYear: year,
      endedSeed: before.world.seed,
      ruleset: input.ruleset,
      now: input.now,
    });
  } else {
    await tx
      .update(worlds)
      .set({ ...worldState, currentYear: year + 1 })
      .where(eq(worlds.id, worldId));
    await refreshProjectedBirthYears(tx, {
      worldId,
      living: livingAtEnd,
      era: after.world.era,
      nextYear: year + 1,
      ruleset: input.ruleset,
      sizedFor: after.world.sizedFor,
    });
  }

  return {
    deaths,
    births: births.length,
    livingAtStart,
    livingAtEnd,
    summary,
    newWorld,
  };
}

// Largest seed node:crypto's randomInt supports, matching the first world's range.
const MAX_SEED = 2 ** 48 - 1;

/**
 * Creates a world: year 1, era 1, with one discovered homeland whose terrain and
 * capacity come from the ruleset. It copies nothing from any other world.
 */
export async function createWorld(
  tx: Transaction,
  input: {
    number: number;
    seed: number;
    ruleset: ActiveRuleset;
    now: Date;
    /** The people the world must have room for. Left out: the ordinary size. */
    sizedFor?: number;
  },
): Promise<{ id: number; number: number }> {
  const { world, stability } = input.ruleset.ruleset;
  // Land is scaled with the cap, so a large world is no more crowded.
  const scale = worldScale(input.ruleset.ruleset, input.sizedFor);
  const [created] = await tx
    .insert(worlds)
    .values({
      number: input.number,
      seed: input.seed,
      startedAt: input.now,
      stability: stability.max,
      sizedFor: input.sizedFor ?? null,
    })
    .returning({ id: worlds.id, number: worlds.number });
  // The homeland's terrain comes from the world's seed.
  const homeland = seedHomeland(input.seed, input.ruleset.ruleset);
  await tx.insert(regions).values({
    worldId: created!.id,
    name: homeland.name,
    terrain: homeland.terrain,
    mapX: homeland.mapX,
    mapY: homeland.mapY,
    capacity: Math.round(world.homelandCapacity * scale),
    discovered: true,
  });
  return created!;
}

/**
 * Opens the world after one that has ended, and carries its whole queue over:
 * the rows themselves are moved, so everyone keeps their joining time and their
 * place, and nobody is lost or doubled. By now the queue includes the old
 * world's dead.
 *
 * The new seed is worked out from the old world's seed and last year, so a
 * replay of the old world opens the same new one.
 */
async function openNextWorld(
  tx: Transaction,
  input: {
    endedWorldId: number;
    endedYear: number;
    endedSeed: number;
    ruleset: ActiveRuleset;
    now: Date;
  },
): Promise<{ id: number; number: number }> {
  const [ended] = await tx
    .select({ number: worlds.number })
    .from(worlds)
    .where(eq(worlds.id, input.endedWorldId));

  // Sized for the people playing now, not the computer-run lineages, so that
  // every one of them can get back in. Fewer than the era's cap changes nothing.
  const { humans } = await countLineages(tx);
  const world = await createWorld(tx, {
    number: (ended?.number ?? 0) + 1,
    seed: rngFor(input.endedSeed, input.endedYear, "newWorld").int(1, MAX_SEED),
    ruleset: input.ruleset,
    now: input.now,
    sizedFor: humans,
  });

  // Guesses were about the world that ended. They go with it, and foresight starts again.
  await tx.delete(predictions).where(eq(predictions.worldId, input.endedWorldId));
  await tx
    .update(queueEntries)
    .set({ worldId: world.id, foresight: 0, projectedBirthYear: null })
    .where(eq(queueEntries.worldId, input.endedWorldId));
  await refreshProjectedBirthYears(tx, {
    worldId: world.id,
    living: 0,
    era: 1,
    nextYear: 1,
    ruleset: input.ruleset,
    sizedFor: humans,
  });

  return world;
}

/**
 * Re-estimates when everyone in a world's queue will be born, and stores it on
 * their queue entries in one statement. Run after every resolved year.
 */
export async function refreshProjectedBirthYears(
  tx: Transaction,
  input: {
    worldId: number;
    living: number;
    era: number;
    nextYear: number;
    ruleset: ActiveRuleset;
    sizedFor?: number | null;
  },
): Promise<void> {
  const waiting = await loadQueueLine(tx, input.worldId);
  if (waiting.length === 0) return;

  const years = projectBirthYears(
    {
      queueLength: waiting.length,
      living: input.living,
      cap: populationCap(input.ruleset.ruleset, input.era, input.sizedFor),
      nextYear: input.nextYear,
      peakLiving: await peakLiving(tx, input.worldId),
    },
    input.ruleset.ruleset,
  );
  const rows = waiting.map((entry, index) => ({ id: entry.id, year: years[index] ?? null }));
  await tx.execute(sql`
    update queue_entries as entry
    set projected_birth_year = projected.year
    from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as projected(id bigint, year integer)
    where entry.id = projected.id
  `);
}

/** Adds one entry to a resolved year's public result. */
export async function setYearSummaryEntry(
  tx: Transaction,
  worldId: number,
  year: number,
  key: string,
  value: unknown,
): Promise<void> {
  await tx
    .update(yearResults)
    .set({
      summary: sql`${yearResults.summary} || ${JSON.stringify({ [key]: value })}::jsonb`,
    })
    .where(and(eq(yearResults.worldId, worldId), eq(yearResults.year, year)));
}

/**
 * Announces a resolved year. Sent inside the resolving transaction: Postgres
 * delivers a notification only when its transaction commits, so nobody is told
 * about a year that might still roll back.
 */
export async function announceYearResolved(
  tx: Transaction,
  event: YearResolvedEvent,
): Promise<void> {
  await tx.execute(sql`select pg_notify(${YEAR_RESOLVED_CHANNEL}, ${JSON.stringify(event)})`);
}

/** Runs `work` in one transaction. For the resolver, which lives outside this package. */
export function inTransaction<T>(db: Database, work: (tx: Transaction) => Promise<T>): Promise<T> {
  return db.transaction(work);
}

/** Which regions of a world border which, as pairs of ids, lower first. */
export async function loadRegionLinks(db: Executor, worldId: number): Promise<[number, number][]> {
  const rows = await db
    .select({ a: regionLinks.regionAId, b: regionLinks.regionBId })
    .from(regionLinks)
    .innerJoin(regions, eq(regions.id, regionLinks.regionAId))
    .where(eq(regions.worldId, worldId))
    .orderBy(regionLinks.regionAId, regionLinks.regionBId);
  return rows.map((row) => [row.a, row.b]);
}
