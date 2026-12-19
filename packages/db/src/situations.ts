import {
  type ActiveModifier,
  type DilemmaSplit,
  type DrawnBefore,
  type Ruleset,
  SITUATION_DECK,
  SITUATION_STEP,
  type SituationDef,
  type SituationEffect,
  type SituationKind,
  conditionSummary,
  drawSituation,
  parseSituations,
  rngFor,
  situationEffectSchema,
} from "@civ/rules";
import { and, asc, desc, eq, gte, lt, notInArray, sql } from "drizzle-orm";
import type { Executor, Transaction } from "./client";
import { situations, worldModifiers, worldSituations, worlds } from "./schema";

/**
 * Situations in the database: the decks, the card each year of each world
 * faces, and the lasting effects that outcomes leave behind.
 */

/**
 * Writes the deck into the database. Safe to run on every deploy: a card is
 * matched by its key and brought up to date. A card dropped from the deck is
 * retired, so it is never drawn again, and stays for the years that drew it.
 */
export async function seedSituations(
  db: Executor,
  deck: readonly SituationDef[] = SITUATION_DECK,
): Promise<number> {
  // Validated before anything is written: a bad card fails here, by name.
  const cards = parseSituations(deck);
  if (cards.length === 0) return 0;
  await db
    .insert(situations)
    .values(cards.map((card) => ({ ...card, retired: false })))
    .onConflictDoUpdate({
      target: situations.key,
      set: {
        era: sql`excluded.era`,
        kind: sql`excluded.kind`,
        title: sql`excluded.title`,
        body: sql`excluded.body`,
        effect: sql`excluded.effect`,
        answerA: sql`excluded.answer_a`,
        answerB: sql`excluded.answer_b`,
        retired: false,
      },
    });
  await db
    .update(situations)
    .set({ retired: true })
    .where(
      notInArray(
        situations.key,
        cards.map((card) => card.key),
      ),
    );
  return cards.length;
}

/** How many past years the draw looks back over, to keep a card from coming up twice running. */
const HISTORY_YEARS = 12;

export interface RevealedSituation {
  /** Null when no card could be drawn: the year is quiet, with nothing to show. */
  situationId: number | null;
  kind: SituationKind;
  title: string | null;
  /** True when the era has no deck at all. Worth an alert: every year will be blank. */
  missingDeck: boolean;
}

/**
 * Draws the situation a world faces in `year` and stores it. Called inside the
 * transaction that resolves the year before, after that year is saved, so the
 * card is public the moment the year opens and never sooner.
 *
 * The draw is seeded by the world and the year. Asked again for a year that
 * already has a row, it changes nothing and returns what is there.
 */
export async function revealSituation(
  tx: Transaction,
  input: { worldId: number; year: number; seed: number; era: number; ruleset: Ruleset },
): Promise<RevealedSituation> {
  const { worldId, year } = input;
  const deck = await tx
    .select({ id: situations.id, era: situations.era, kind: situations.kind })
    .from(situations)
    .where(and(eq(situations.era, input.era), eq(situations.retired, false)))
    .orderBy(asc(situations.id));

  const history: DrawnBefore[] = (
    await tx
      .select({ id: worldSituations.situationId, kind: situations.kind })
      .from(worldSituations)
      .innerJoin(situations, eq(situations.id, worldSituations.situationId))
      .where(
        and(
          eq(worldSituations.worldId, worldId),
          lt(worldSituations.year, year),
          gte(worldSituations.year, year - HISTORY_YEARS),
        ),
      )
      .orderBy(desc(worldSituations.year))
  ).map((row) => ({ id: row.id!, kind: row.kind }));

  const situationId = drawSituation(
    input.ruleset,
    input.era,
    rngFor(input.seed, year, SITUATION_STEP),
    history,
    deck,
  );
  await tx
    .insert(worldSituations)
    .values({ worldId, year, situationId })
    .onConflictDoNothing({ target: [worldSituations.worldId, worldSituations.year] });

  // What is stored, which is this draw unless the year already had a row.
  const [stored] = await tx
    .select({ id: situations.id, kind: situations.kind, title: situations.title })
    .from(worldSituations)
    .leftJoin(situations, eq(situations.id, worldSituations.situationId))
    .where(and(eq(worldSituations.worldId, worldId), eq(worldSituations.year, year)));
  return {
    situationId: stored?.id ?? null,
    kind: stored?.kind ?? "quiet",
    title: stored?.title ?? null,
    missingDeck: deck.length === 0,
  };
}

/** A year's card as the resolver needs it: what it changes, not what it says. */
export interface YearSituation {
  id: number;
  key: string;
  kind: SituationKind;
  title: string;
  answerA: string | null;
  answerB: string | null;
  effect: SituationEffect;
}

/** The card a world's year faces, or null when it has none. */
export async function loadYearSituation(
  db: Executor,
  worldId: number,
  year: number,
): Promise<YearSituation | null> {
  const [row] = await db
    .select({
      id: situations.id,
      key: situations.key,
      kind: situations.kind,
      title: situations.title,
      answerA: situations.answerA,
      answerB: situations.answerB,
      effect: situations.effect,
    })
    .from(worldSituations)
    .innerJoin(situations, eq(situations.id, worldSituations.situationId))
    .where(and(eq(worldSituations.worldId, worldId), eq(worldSituations.year, year)));
  if (!row) return null;
  // Stored effects were validated when seeded; a row edited by hand is read as doing nothing.
  const effect = situationEffectSchema.safeParse(row.effect);
  const { effect: _raw, ...card } = row;
  return { ...card, effect: effect.success ? effect.data : {} };
}

/** Records how a year's dilemma came out. Counts and shares only. */
export async function saveDilemmaSplit(
  tx: Transaction,
  input: { worldId: number; year: number; split: DilemmaSplit },
): Promise<void> {
  await tx
    .update(worldSituations)
    .set({ dilemmaSplit: input.split })
    .where(and(eq(worldSituations.worldId, input.worldId), eq(worldSituations.year, input.year)));
}

/** The lasting effects that have not run out by `year`: those that apply to it or to a later year. */
export async function loadModifiers(
  db: Executor,
  worldId: number,
  year: number,
): Promise<ActiveModifier[]> {
  const rows = await db
    .select()
    .from(worldModifiers)
    .where(and(eq(worldModifiers.worldId, worldId), gte(worldModifiers.endsYear, year)))
    .orderBy(asc(worldModifiers.year), asc(worldModifiers.id));
  return rows.map((row) => ({
    source: row.source,
    type: row.type,
    fromYear: row.year,
    endsYear: row.endsYear,
    values: row.values as ActiveModifier["values"],
  }));
}

/** Stores the lasting effects that began in `year`. A year run again stores nothing twice. */
export async function saveModifiers(
  tx: Transaction,
  input: { worldId: number; year: number; modifiers: readonly ActiveModifier[] },
): Promise<void> {
  const begun = input.modifiers.filter((modifier) => modifier.fromYear === input.year);
  if (begun.length === 0) return;
  await tx
    .insert(worldModifiers)
    .values(
      begun.map((modifier) => ({
        worldId: input.worldId,
        year: modifier.fromYear,
        source: modifier.source,
        type: modifier.type,
        endsYear: modifier.endsYear,
        values: modifier.values,
      })),
    )
    .onConflictDoNothing();
}

/** A year's situation as anyone may see it. */
export interface SituationView {
  /** The card's id. Null for a year with nothing drawn. */
  id: number | null;
  year: number;
  kind: SituationKind;
  title: string | null;
  body: string | null;
  /** The two answers. Null unless it is a dilemma. */
  answerA: string | null;
  answerB: string | null;
  /** What a condition changes, in plain words. Empty for anything else. */
  effects: string[];
  /** The raw multipliers behind `effects`. Null unless it is a condition. */
  effect: {
    foodMult: number;
    workMult: number;
    exploreChanceMult: number;
    restRiskMult: number;
  } | null;
  /**
   * How the dilemma came out. Always null for a year that has not resolved: a
   * split is only ever returned once its year is over.
   */
  dilemmaSplit: DilemmaSplit | null;
}

/**
 * One year's situation in one world. `resolved` says whether that year is
 * over, which is the only thing that lets a dilemma's split out.
 */
export async function loadSituationView(
  db: Executor,
  input: { worldId: number; year: number; resolved: boolean },
): Promise<SituationView> {
  const [row] = await db
    .select({
      id: situations.id,
      kind: situations.kind,
      title: situations.title,
      body: situations.body,
      answerA: situations.answerA,
      answerB: situations.answerB,
      effect: situations.effect,
      dilemmaSplit: worldSituations.dilemmaSplit,
    })
    .from(worldSituations)
    .leftJoin(situations, eq(situations.id, worldSituations.situationId))
    .where(and(eq(worldSituations.worldId, input.worldId), eq(worldSituations.year, input.year)));

  const kind: SituationKind = row?.kind ?? "quiet";
  const parsed = situationEffectSchema.safeParse(row?.effect ?? {});
  const { dilemmaEffect: _sides, ...condition } = parsed.success ? parsed.data : {};
  return {
    id: row?.id ?? null,
    year: input.year,
    kind,
    title: row?.title ?? null,
    body: row?.body ?? null,
    answerA: kind === "dilemma" ? (row?.answerA ?? null) : null,
    answerB: kind === "dilemma" ? (row?.answerB ?? null) : null,
    effects: kind === "condition" ? conditionSummary(condition) : [],
    effect:
      kind === "condition"
        ? {
            foodMult: condition.foodMult ?? 1,
            workMult: condition.workMult ?? 1,
            exploreChanceMult: condition.exploreChanceMult ?? 1,
            restRiskMult: condition.restRiskMult ?? 1,
          }
        : null,
    // The gate: nothing of a year still being lived, even if a row somehow held it.
    dilemmaSplit: input.resolved ? ((row?.dilemmaSplit as DilemmaSplit | null) ?? null) : null,
  };
}

export type PublicSituationResult =
  | {
      status: "ok";
      world: { number: number; currentYear: number };
      situation: SituationView;
    }
  | { status: "no_world" }
  | { status: "no_such_year"; currentYear: number };

/**
 * The situation for a year of the active world: the year being lived by
 * default, or a past year. A year yet to come has nothing to show, whatever
 * the table holds.
 */
export async function loadPublicSituation(
  db: Executor,
  year: number | null,
): Promise<PublicSituationResult> {
  const [world] = await db
    .select({ id: worlds.id, number: worlds.number, currentYear: worlds.currentYear })
    .from(worlds)
    .where(eq(worlds.status, "active"))
    .limit(1);
  if (!world) return { status: "no_world" };
  const wanted = year ?? world.currentYear;
  if (wanted < 1 || wanted > world.currentYear) {
    return { status: "no_such_year", currentYear: world.currentYear };
  }
  return {
    status: "ok",
    world: { number: world.number, currentYear: world.currentYear },
    situation: await loadSituationView(db, {
      worldId: world.id,
      year: wanted,
      resolved: wanted < world.currentYear,
    }),
  };
}

/** The cataclysms forecast for a world. Private: see warningsFor in the rules. */
export async function loadWarnedEvents(
  db: Executor,
  worldId: number,
): Promise<{ year: number; type: string; tier: string }[]> {
  const [row] = await db
    .select({ warnedEvents: worlds.warnedEvents })
    .from(worlds)
    .where(eq(worlds.id, worldId));
  return row?.warnedEvents ?? [];
}
