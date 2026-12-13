import {
  type GoalDef,
  type GoalProgress,
  type GoldEntry,
  type LineageRecord,
  type Ruleset,
  type YearState,
  drawGoals,
  evaluateTitles,
  rngFor,
  updateLineageRecord,
} from "@civ/rules";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { loadGoalCatalogue } from "./catalogue";
import type { Database, Executor, Transaction } from "./client";
import {
  GOLD_REASON_NAMES,
  characterGoals,
  characters,
  goals,
  goldEntries,
  lineageTitles,
  lineages,
  regions,
  skills,
  worlds,
  yearResults,
} from "./schema";

/**
 * What a character builds up over a life, and a lineage over many: gold, a
 * skill, personal goals, the lineage's record and its titles. Loaded for a
 * year's resolution and saved with it, all in the resolver's transaction.
 */

type GoldReason = (typeof GOLD_REASON_NAMES)[number];

const CHUNK = 5000;
const chunks = <T>(rows: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(rows.length / CHUNK) }, (_, index) =>
    rows.slice(index * CHUNK, (index + 1) * CHUNK),
  );

/** Each living character's goals, by character id. */
export async function loadCharacterGoals(
  db: Executor,
  characterIds: readonly number[],
): Promise<Map<number, GoalProgress[]>> {
  const byCharacter = new Map<number, GoalProgress[]>();
  if (characterIds.length === 0) return byCharacter;
  const rows = await db
    .select({
      characterId: characterGoals.characterId,
      goalId: characterGoals.goalId,
      progress: characterGoals.progress,
      completedYear: characterGoals.completedYear,
    })
    .from(characterGoals)
    .where(inArray(characterGoals.characterId, [...characterIds]))
    .orderBy(characterGoals.id);
  for (const { characterId, ...goal } of rows) {
    const list = byCharacter.get(characterId) ?? [];
    list.push(goal);
    byCharacter.set(characterId, list);
  }
  return byCharacter;
}

/**
 * How many characters have learned each skill in a world so far, from the
 * published results of its resolved years.
 */
export async function loadLearnedBefore(
  db: Executor,
  worldId: number,
): Promise<Record<string, number>> {
  const rows = await db.execute<{ skill: string; learners: number }>(sql`
    select learned.key as skill, sum(learned.value::int)::int as learners
    from ${yearResults},
      jsonb_each_text(coalesce(${yearResults.summary}->'learning'->'learned', '{}'::jsonb)) as learned
    where ${yearResults.worldId} = ${worldId}
    group by learned.key
  `);
  return Object.fromEntries(rows.map((row) => [row.skill, Number(row.learners)]));
}

/**
 * Gives newborns their three goals. Drawn once, here, from a stream keyed by
 * the character, so asking again can never reroll them. A lineage's last life's
 * goals are avoided where the pool allows.
 */
export async function drawGoalsForNewborns(
  tx: Transaction,
  input: {
    seed: number;
    /** The year the newborns count as born in. */
    year: number;
    era: number;
    newborns: readonly { id: number; lineageId: number }[];
    catalogue: readonly GoalDef[];
  },
): Promise<void> {
  if (input.newborns.length === 0 || input.catalogue.length === 0) return;
  const newIds = input.newborns.map((newborn) => newborn.id);
  const lineageIds = input.newborns.map((newborn) => newborn.lineageId);

  // Each lineage's life before this one, and the goals it held.
  const previous = await tx.execute<{ lineage_id: number; goal_id: string }>(sql`
    select life.lineage_id, held.goal_id
    from ${characterGoals} as held
    join ${characters} as life on life.id = held.character_id
    where life.id in (
      select max(earlier.id) from ${characters} as earlier
      where earlier.lineage_id in ${lineageIds} and earlier.id not in ${newIds}
      group by earlier.lineage_id
    )
  `);
  const lastGoals = new Map<number, string[]>();
  for (const row of previous) {
    const list = lastGoals.get(Number(row.lineage_id)) ?? [];
    list.push(row.goal_id);
    lastGoals.set(Number(row.lineage_id), list);
  }

  const rows = input.newborns.flatMap((newborn) =>
    drawGoals(
      input.era,
      input.catalogue,
      rngFor(input.seed, input.year, `goals:${newborn.id}`),
      lastGoals.get(newborn.lineageId) ?? [],
    ).map((goalId) => ({ characterId: newborn.id, goalId })),
  );
  if (rows.length > 0) await tx.insert(characterGoals).values(rows).onConflictDoNothing();
}

/**
 * Gives goals to living characters who have none: those born before goals
 * existed. Safe to run on every deploy; a character who has goals is left alone.
 */
export async function backfillGoals(db: Database): Promise<number> {
  return db.transaction(async (tx) => {
    const catalogue = await loadGoalCatalogue(tx);
    const active = await tx
      .select({ id: worlds.id, seed: worlds.seed, year: worlds.currentYear, era: worlds.era })
      .from(worlds)
      .where(eq(worlds.status, "active"));
    let given = 0;
    for (const world of active) {
      const without = await tx
        .select({ id: characters.id, lineageId: characters.lineageId })
        .from(characters)
        .where(
          and(
            eq(characters.worldId, world.id),
            isNull(characters.diedYear),
            sql`not exists (select 1 from ${characterGoals} where ${characterGoals.characterId} = ${characters.id})`,
          ),
        )
        .orderBy(characters.id);
      for (const batch of chunks(without)) {
        await drawGoalsForNewborns(tx, {
          seed: world.seed,
          year: world.year,
          era: world.era,
          newborns: batch,
          catalogue,
        });
      }
      given += without.length;
    }
    return given;
  });
}

/**
 * Adds one entry to a character's ledger and moves their balance with it, in
 * the caller's transaction. The only way gold changes outside a year's
 * resolution. It takes a lock on the character, so two spends at once cannot
 * both go through, and refuses anything that would take the balance below zero.
 *
 * There is deliberately no way to name a second character: gold cannot be
 * given to anyone.
 */
export async function addGoldEntry(
  tx: Transaction,
  input: { characterId: number; year: number; amount: number; reason: GoldReason },
): Promise<
  | { status: "ok"; balance: number }
  | { status: "insufficient_gold"; balance: number }
  | { status: "not_living" }
> {
  if (!Number.isInteger(input.amount) || input.amount === 0) {
    throw new Error("A gold entry needs a whole amount that is not zero");
  }
  const [owner] = await tx
    .select({ gold: characters.gold })
    .from(characters)
    .where(and(eq(characters.id, input.characterId), isNull(characters.diedYear)))
    .for("update");
  if (!owner) return { status: "not_living" };
  const balance = owner.gold + input.amount;
  if (balance < 0) return { status: "insufficient_gold", balance: owner.gold };

  await tx.insert(goldEntries).values(input);
  await tx.update(characters).set({ gold: balance }).where(eq(characters.id, input.characterId));
  return { status: "ok", balance };
}

/** One character's ledger for a year, oldest first. Private to its owner. */
export async function loadGoldEntries(
  db: Executor,
  characterId: number,
  year: number,
): Promise<{ reason: GoldReason; amount: number }[]> {
  return db
    .select({ reason: goldEntries.reason, amount: goldEntries.amount })
    .from(goldEntries)
    .where(and(eq(goldEntries.characterId, characterId), eq(goldEntries.year, year)))
    .orderBy(goldEntries.id);
}

/** A year's entries with one row for each character and reason. */
function mergeEntries(entries: readonly GoldEntry[]): GoldEntry[] {
  const merged = new Map<string, GoldEntry>();
  for (const entry of entries) {
    const key = `${entry.characterId}:${entry.reason}`;
    const found = merged.get(key);
    merged.set(key, found ? { ...found, amount: found.amount + entry.amount } : { ...entry });
  }
  return [...merged.values()].filter((entry) => entry.amount !== 0);
}

/**
 * Saves what a resolved year did to gold, goals and lineage records. The
 * balances themselves (characters.gold) are written with the characters; this
 * writes the ledger rows that explain them.
 */
export async function saveProgress(
  tx: Transaction,
  input: { before: YearState; after: YearState; ruleset: Ruleset },
): Promise<{ titlesEarned: number }> {
  const { before, after } = input;
  const year = before.world.year;

  for (const batch of chunks(mergeEntries(after.goldEntries ?? []))) {
    await tx.insert(goldEntries).values(batch.map((entry) => ({ ...entry, year })));
  }

  for (const batch of chunks(after.goalUpdates ?? [])) {
    const rows = batch.map(({ characterId, goalId, progress, completedYear }) => ({
      character: characterId,
      goal: goalId,
      progress,
      completed: completedYear,
    }));
    // A finished goal is never touched again: completed_year is set once.
    await tx.execute(sql`
      update character_goals as held
      set progress = changed.progress, completed_year = changed.completed
      from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
        as changed(character bigint, goal text, progress integer, completed integer)
      where held.character_id = changed.character
        and held.goal_id = changed.goal
        and held.completed_year is null
    `);
  }

  // The lineage records, added up per lineage in one statement.
  const increments = updateLineageRecord(before, after);
  for (const batch of chunks(increments)) {
    const rows = batch.map((increment) => ({
      lineage: increment.lineageId,
      life: increment.lifeEnded ?? 0,
      eras: increment.erasWitnessed,
      dieoffs: increment.dieOffsSurvived,
      goals: increment.goalsCompleted,
      discoveries: increment.discoveries,
      projects: increment.projectsContributed,
    }));
    await tx.execute(sql`
      update lineages as lineage
      set longest_life = greatest(lineage.longest_life, added.life),
          eras_witnessed = lineage.eras_witnessed + added.eras,
          die_offs_survived = lineage.die_offs_survived + added.dieoffs,
          goals_completed = lineage.goals_completed + added.goals,
          discoveries = lineage.discoveries + added.discoveries,
          projects_contributed = lineage.projects_contributed + added.projects
      from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
        as added(lineage bigint, life integer, eras integer, dieoffs integer,
                 goals integer, discoveries integer, projects integer)
      where lineage.id = added.lineage
    `);
  }

  // Titles, for every lineage whose record moved, and for those born this year
  // (a birth adds a life).
  const touched = [
    ...new Set([
      ...increments.map((increment) => increment.lineageId),
      ...after.births.map((birth) => birth.lineageId),
    ]),
  ];
  const titlesEarned = await awardTitles(tx, touched, year, input.ruleset);
  return { titlesEarned };
}

/**
 * Awards every title these lineages' records have now earned. A title is
 * awarded once: the unique rule on (lineage, title) makes a repeat a no-op.
 */
export async function awardTitles(
  tx: Transaction,
  lineageIds: readonly number[],
  year: number,
  ruleset: Ruleset,
): Promise<number> {
  if (lineageIds.length === 0 || ruleset.titles.length === 0) return 0;
  let earned = 0;
  for (const batch of chunks(lineageIds)) {
    const records = await tx
      .select({
        id: lineages.id,
        lives: lineages.lives,
        longestLife: lineages.longestLife,
        erasWitnessed: lineages.erasWitnessed,
        dieOffsSurvived: lineages.dieOffsSurvived,
        goalsCompleted: lineages.goalsCompleted,
        discoveries: lineages.discoveries,
        projectsContributed: lineages.projectsContributed,
      })
      .from(lineages)
      // Titles are for people: a computer-run lineage never earns one.
      .where(and(inArray(lineages.id, batch), eq(lineages.isBot, false)));
    const held = await tx
      .select({ lineageId: lineageTitles.lineageId, title: lineageTitles.title })
      .from(lineageTitles)
      .where(inArray(lineageTitles.lineageId, batch));
    const heldBy = new Map<number, string[]>();
    for (const row of held) {
      heldBy.set(row.lineageId, [...(heldBy.get(row.lineageId) ?? []), row.title]);
    }
    const rows = records.flatMap(({ id, ...record }) =>
      evaluateTitles(record satisfies LineageRecord, heldBy.get(id) ?? [], ruleset).map(
        (title) => ({ lineageId: id, title, earnedYear: year }),
      ),
    );
    if (rows.length > 0) {
      const inserted = await tx
        .insert(lineageTitles)
        .values(rows)
        .onConflictDoNothing()
        .returning({ id: lineageTitles.id });
      earned += inserted.length;
    }
  }
  return earned;
}

/** The single highest longest life across every lineage in every world. */
export async function longestLifeEver(
  db: Executor,
): Promise<{ lineageId: number; name: string; years: number } | null> {
  const [row] = await db
    .select({ lineageId: lineages.id, name: lineages.name, years: lineages.longestLife })
    .from(lineages)
    .where(and(sql`${lineages.longestLife} > 0`, eq(lineages.isBot, false)))
    .orderBy(desc(lineages.longestLife), lineages.id)
    .limit(1);
  return row ?? null;
}

/** The living character born earliest in a world. */
export async function oldestLivingCharacter(
  db: Executor,
  worldId: number,
): Promise<{ lineageId: number; name: string; bornYear: number } | null> {
  const [row] = await db
    .select({ lineageId: lineages.id, name: lineages.name, bornYear: characters.bornYear })
    .from(characters)
    .innerJoin(lineages, eq(lineages.id, characters.lineageId))
    .where(
      and(eq(characters.worldId, worldId), isNull(characters.diedYear), eq(lineages.isBot, false)),
    )
    .orderBy(characters.bornYear, characters.id)
    .limit(1);
  return row ?? null;
}

/** One goal of a life, with its words and how far it has got. */
export interface GoalView {
  goalId: string;
  description: string;
  type: string;
  progress: number;
  target: number;
  completedYear: number | null;
}

/** The goals of one character, in the order they were drawn. */
export async function loadGoalViews(db: Executor, characterId: number): Promise<GoalView[]> {
  const rows = await db
    .select({
      goalId: characterGoals.goalId,
      description: goals.description,
      condition: goals.condition,
      progress: characterGoals.progress,
      completedYear: characterGoals.completedYear,
    })
    .from(characterGoals)
    .innerJoin(goals, eq(goals.id, characterGoals.goalId))
    .where(eq(characterGoals.characterId, characterId))
    .orderBy(characterGoals.id);
  return rows.map((row) => ({
    goalId: row.goalId,
    description: row.description,
    type: row.condition.type,
    progress: row.progress,
    target: row.condition.target,
    completedYear: row.completedYear,
  }));
}

/** The current goals of a user's living character. Empty for the dead and the queued. */
export async function loadGoalsForUser(db: Executor, userId: number): Promise<GoalView[]> {
  const [living] = await db
    .select({ id: characters.id })
    .from(characters)
    .innerJoin(lineages, eq(lineages.id, characters.lineageId))
    .where(and(eq(lineages.userId, userId), isNull(characters.diedYear)))
    .limit(1);
  return living ? loadGoalViews(db, living.id) : [];
}

/** A lineage's own view of itself: its record, its titles and its current life. */
export interface LineageProfile {
  lineage: { id: number; name: string };
  record: LineageRecord;
  titles: { title: string; earnedYear: number }[];
  /** The living character, or null while dead or waiting. Gold is private to its owner. */
  character: {
    region: string;
    skill: { id: string; name: string; role: string } | null;
    skillLevel: number;
    bornYear: number;
    /** From the world's current year, never from a clock. */
    yearsLived: number;
    gold: number;
  } | null;
}

export async function loadLineageProfile(
  db: Executor,
  userId: number,
): Promise<LineageProfile | null> {
  const [row] = await db
    .select({
      id: lineages.id,
      name: lineages.name,
      lives: lineages.lives,
      longestLife: lineages.longestLife,
      erasWitnessed: lineages.erasWitnessed,
      dieOffsSurvived: lineages.dieOffsSurvived,
      goalsCompleted: lineages.goalsCompleted,
      discoveries: lineages.discoveries,
      projectsContributed: lineages.projectsContributed,
    })
    .from(lineages)
    .where(eq(lineages.userId, userId))
    .limit(1);
  if (!row) return null;
  const { id, name, ...record } = row;

  const titles = await db
    .select({ title: lineageTitles.title, earnedYear: lineageTitles.earnedYear })
    .from(lineageTitles)
    .where(eq(lineageTitles.lineageId, id))
    .orderBy(lineageTitles.earnedYear, lineageTitles.id);

  const [life] = await db
    .select({
      region: regions.name,
      skillId: characters.skillId,
      skillName: skills.name,
      skillRole: skills.role,
      skillLevel: characters.skillLevel,
      bornYear: characters.bornYear,
      gold: characters.gold,
      worldYear: worlds.currentYear,
    })
    .from(characters)
    .innerJoin(regions, eq(regions.id, characters.regionId))
    .innerJoin(worlds, eq(worlds.id, characters.worldId))
    .leftJoin(skills, eq(skills.id, characters.skillId))
    .where(and(eq(characters.lineageId, id), isNull(characters.diedYear)))
    .limit(1);

  return {
    lineage: { id, name },
    record,
    titles,
    character: life
      ? {
          region: life.region,
          skill:
            life.skillId && life.skillName && life.skillRole
              ? { id: life.skillId, name: life.skillName, role: life.skillRole }
              : null,
          skillLevel: life.skillLevel,
          bornYear: life.bornYear,
          yearsLived: life.worldYear - life.bornYear,
          gold: life.gold,
        }
      : null,
  };
}

/** One skill's adoption, as published with the last resolved year. */
export interface AdoptionView {
  skillId: string;
  name: string;
  role: string;
  era: number;
  share: number;
  bandMin: number;
  bandMax: number;
  status: "below" | "inside" | "above";
  judged: boolean;
  indicator: string;
}

/**
 * Adoption for the active world, read from the last resolved year's published
 * result. It never counts living characters: a share that moved during the
 * open year would give away what people are choosing.
 */
export async function loadAdoption(
  db: Executor,
): Promise<{ year: number | null; era: number; skills: AdoptionView[] } | null> {
  const [world] = await db
    .select({ id: worlds.id, era: worlds.era })
    .from(worlds)
    .where(eq(worlds.status, "active"))
    .limit(1);
  if (!world) return null;
  const [latest] = await db
    .select({ year: yearResults.year, summary: yearResults.summary })
    .from(yearResults)
    .where(eq(yearResults.worldId, world.id))
    .orderBy(desc(yearResults.year))
    .limit(1);
  const published =
    (
      latest?.summary as
        | {
            adoption?: {
              shares?: (Omit<AdoptionView, "name" | "role" | "era" | "bandMin" | "bandMax"> & {
                bandMin?: number;
                bandMax?: number;
              })[];
            };
          }
        | undefined
    )?.adoption?.shares ?? [];
  const bySkill = new Map(published.map((entry) => [entry.skillId, entry]));

  const catalogue = await db.select().from(skills).orderBy(skills.era, skills.id);
  return {
    year: latest?.year ?? null,
    era: world.era,
    skills: catalogue
      // Every skill of this era or an earlier one, and the gateway to the next.
      .filter((skill) => skill.era <= world.era || (skill.isGateway && skill.era === world.era + 1))
      .map((skill) => {
        const found = bySkill.get(skill.id);
        return {
          skillId: skill.id,
          name: skill.name,
          role: skill.role,
          era: skill.era,
          share: found?.share ?? 0,
          // The band the year was judged against: a political structure can
          // widen or narrow it. Years from before that was recorded use the catalogue's.
          bandMin: found?.bandMin ?? skill.safeBandMin,
          bandMax: found?.bandMax ?? skill.safeBandMax,
          status: found?.status ?? "inside",
          judged: found?.judged ?? false,
          indicator: found?.indicator ?? `${skill.name}: no year has been resolved yet`,
        };
      }),
  };
}

// Re-exported so callers that only need the list of reasons do not reach into the schema.
export { GOLD_REASON_NAMES };
