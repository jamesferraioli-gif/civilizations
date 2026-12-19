import { explainYear, strainReason } from "./explain";
import { type GoalView, loadGoalViews, loadGoldEntries } from "./progress";
import {
  type PoliticsState,
  type PoliticsSummary,
  type Ruleset,
  SCALE_IDS,
  type ScaleId,
  type StrainLevel,
  initialPolitics,
  populationCap,
  ATTRITION_TRIGGERS,
  type AttritionTrigger,
  type RiskLevel,
  WINDFALL_NAMES,
  type WindfallType,
  currentPopulationCap,
  isActive,
  projectBirthYears,
  strainLevel,
  structureOf,
} from "@civ/rules";
import { and, asc, desc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { findAttritionEvent, ownSurvival } from "./attrition-view";
import type { Database, Executor } from "./client";
import { type SituationView, loadModifiers, loadSituationView } from "./situations";
import {
  type ActionType,
  actions,
  characters,
  lineages,
  queueEntries,
  regions,
  tickRuns,
  worlds,
  yearResults,
} from "./schema";

/**
 * Read-only views of the world for the screens: the public dashboard, a
 * player's place in the queue, a player's own year in review, and the health of
 * the daily resolution.
 *
 * Everything public here is a total. Nothing reads an individual's action
 * except for that individual.
 */

interface ActiveWorldRow {
  id: number;
  number: number;
  year: number;
  era: number;
  knowledge: number;
  stability: number;
  startedAt: Date;
  politics: PoliticsState | null;
  sizedFor: number | null;
  lastCataclysmYear: number | null;
}

async function activeWorld(db: Database): Promise<ActiveWorldRow | null> {
  const [world] = await db
    .select({
      id: worlds.id,
      number: worlds.number,
      year: worlds.currentYear,
      era: worlds.era,
      knowledge: worlds.knowledge,
      stability: worlds.stability,
      startedAt: worlds.startedAt,
      politics: worlds.politics,
      sizedFor: worlds.sizedFor,
      lastCataclysmYear: worlds.lastCataclysmYear,
    })
    .from(worlds)
    .where(eq(worlds.status, "active"))
    .limit(1);
  return world ?? null;
}

async function livingCount(db: Database, worldId: number): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(characters)
    .where(and(eq(characters.worldId, worldId), isNull(characters.diedYear)));
  return row?.count ?? 0;
}

/**
 * The most ever alive at once in a world, by the end of any resolved year, or
 * now if more are alive now. A world that has reached the open-door number is
 * grown up: see isYoungWorld in the rules.
 */
export async function peakLiving(db: Executor, worldId: number): Promise<number> {
  const [row] = await db
    .select({
      peak: sql<number>`greatest(
        coalesce(max((${yearResults.summary}->'population'->>'end')::int), 0),
        (select count(*)::int from characters as alive
         where alive.world_id = ${worldId} and alive.died_year is null)
      )`,
    })
    .from(yearResults)
    .where(eq(yearResults.worldId, worldId));
  return Number(row?.peak ?? 0);
}

/** How many recent years of population are kept for the collapse line. More than any ruleset's window. */
const RECENT_YEARS = 60;

/**
 * How many were alive now and at the end of each of a world's recent years,
 * newest first. Collapse is measured against the most among the first few:
 * see collapseFor in the rules.
 */
export async function loadRecentLiving(db: Executor, worldId: number): Promise<number[]> {
  const [now] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(characters)
    .where(and(eq(characters.worldId, worldId), isNull(characters.diedYear)));
  const rows = await db
    .select({ end: sql<number | null>`(${yearResults.summary}->'population'->>'end')::int` })
    .from(yearResults)
    .where(eq(yearResults.worldId, worldId))
    .orderBy(desc(yearResults.year))
    .limit(RECENT_YEARS);
  // The present count stands for the year just ended, which is the first row.
  return [now?.count ?? 0, ...rows.slice(1).map((row) => Number(row.end ?? 0))];
}

async function queueLength(db: Database, worldId: number): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(queueEntries)
    .where(eq(queueEntries.worldId, worldId));
  return row?.count ?? 0;
}

async function yearStart(db: Database, world: ActiveWorldRow): Promise<Date> {
  const [last] = await db
    .select({ resolvedAt: yearResults.resolvedAt })
    .from(yearResults)
    .where(eq(yearResults.worldId, world.id))
    .orderBy(desc(yearResults.year))
    .limit(1);
  return last?.resolvedAt ?? world.startedAt;
}

async function isTickRunning(db: Database, world: ActiveWorldRow): Promise<boolean> {
  const [running] = await db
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
  return !!running;
}

/** The totals a resolved year published. Read defensively: old years may lack some. */
export interface YearTotals {
  year: number;
  resolvedAt: Date;
  populationStart: number;
  births: number;
  deaths: number;
  populationEnd: number;
  deathsByCause: Record<string, number>;
  /** Gold paid to each survivor that year. */
  goldPerSurvivor: number;
  /** Food for the year, or null for a year resolved before food was tallied. */
  food: { produced: number; consumed: number; shortfall: number; reserve: number } | null;
  /** True when that year's food in store would not have fed the living for a year. */
  foodReserveLow: boolean;
  /** The cataclysm that struck that year, if one did. */
  cataclysm: { type: string; name: string; tier: string } | null;
  /** The windfall that came that year, if one did. */
  windfall: { type: string; name: string } | null;
  /** Why the year went as it did, in plain sentences. Totals only. */
  reasons: string[];
}

function totalsOf(row: { year: number; summary: unknown; resolvedAt: Date }): YearTotals {
  const summary = (row.summary ?? {}) as {
    population?: { start?: number; births?: number; deaths?: number; end?: number };
    deathsByCause?: Record<string, number>;
    gold?: { perCharacter?: number };
    tally?: {
      food?: { produced?: number; consumed?: number; shortfall?: number; reserve?: number };
      indicators?: { foodReserveLow?: boolean };
    };
    cataclysm?: { type?: string; name?: string; tier?: string };
    windfall?: { type?: string; name?: string };
  };
  const food = summary.tally?.food;
  const struck = summary.cataclysm;
  return {
    reasons: explainYear(row.summary),
    year: row.year,
    resolvedAt: row.resolvedAt,
    populationStart: summary.population?.start ?? 0,
    births: summary.population?.births ?? 0,
    deaths: summary.population?.deaths ?? 0,
    populationEnd: summary.population?.end ?? 0,
    deathsByCause: summary.deathsByCause ?? {},
    goldPerSurvivor: summary.gold?.perCharacter ?? 0,
    food: food
      ? {
          produced: food.produced ?? 0,
          consumed: food.consumed ?? 0,
          shortfall: food.shortfall ?? 0,
          reserve: food.reserve ?? 0,
        }
      : null,
    foodReserveLow: summary.tally?.indicators?.foodReserveLow ?? false,
    cataclysm: struck?.type
      ? { type: struck.type, name: struck.name ?? struck.type, tier: struck.tier ?? "unknown" }
      : null,
    windfall: summary.windfall?.type
      ? { type: summary.windfall.type, name: summary.windfall.name ?? summary.windfall.type }
      : null,
  };
}

/** One of the three public scales, as the dashboard shows it. */
export interface ScaleView {
  id: ScaleId;
  /** From -1 (the low end) to 1 (the high end). Neither end is the good one. */
  value: number;
  /** What each end is called. */
  low: string;
  high: string;
}

/** The world's political structure, as anyone may see it. */
export interface PoliticsView {
  structure: {
    id: string;
    name: string;
    sinceYear: number;
    /** What it does well and what it costs, in plain description. */
    strengths: string[];
    costs: string[];
  };
  scales: ScaleView[];
  /** Share who submitted a turn in the last resolved year. Null before any year. */
  turnout: number | null;
  /** A level and a cause. Never a chance and never a date. */
  strain: { level: StrainLevel; reason: string | null };
  /** False while no structure can break: in the first era there is nowhere else to go. */
  canBreak: boolean;
  /** What people hold, in plain statements. Never who did what. */
  readings: string[];
}

const SCALE_ENDS: Record<ScaleId, { low: string; high: string }> = {
  power: { low: "Dispersed", high: "Concentrated" },
  economy: { low: "Individual", high: "Collective" },
  rule: { low: "Free", high: "Ordered" },
};

const asPercent = (share: number) =>
  new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 0 }).format(share);

/** The politics of a world, from what it has stored and its last year's result. */
export function politicsView(
  world: { era: number; year: number; politics: PoliticsState | null },
  lastSummary: unknown,
  ruleset: Ruleset,
): PoliticsView {
  const politics = world.politics ?? initialPolitics(world.era, world.year);
  const structure = structureOf(politics);
  const last = (lastSummary as { politics?: Partial<PoliticsSummary> } | null)?.politics;
  const level = strainLevel(politics.strain, ruleset);
  const share = (id: string) => last?.signals?.find((signal) => signal.id === id)?.value;

  const readings: string[] = [];
  const gold = share("goldTopShare");
  if (gold !== undefined) {
    readings.push(
      `The richest ${asPercent(ruleset.politics.topShareOf)} hold ${asPercent(gold)} of the gold.`,
    );
  }
  const hoarded = share("hoarding");
  if (hoarded !== undefined) {
    readings.push(
      `${asPercent(hoarded)} of the living hold ${ruleset.politics.hoardGold} gold or more, unspent.`,
    );
  }
  const order = share("orderSkills");
  if (order !== undefined) {
    readings.push(`${asPercent(order)} of the living hold a skill that keeps order.`);
  }

  return {
    structure: {
      id: structure.id,
      name: structure.name,
      sinceYear: politics.sinceYear,
      strengths: [...structure.strengths],
      costs: [...structure.costs],
    },
    // To two places: enough to see a scale move from year to year.
    scales: SCALE_IDS.map((id) => ({
      id,
      value: Math.round(politics.scales[id] * 100) / 100,
      ...SCALE_ENDS[id],
    })),
    turnout: last?.turnout ?? null,
    strain: {
      level,
      reason: level === "none" ? null : `${strainReason(last?.strain?.cause ?? null)}.`,
    },
    canBreak: world.era >= ruleset.politics.snapsFromEra,
    readings,
  };
}

export interface Dashboard {
  world: { id: number; number: number; year: number; era: number };
  /** Food in store across every discovered region. */
  foodReserve: number;
  /** Risk indicators, worked out from the present. Never anything about cataclysms. */
  /**
   * Attrition warning signs from the last resolved year: each active trigger's
   * level and cause. Never a chance and never a date.
   */
  warnings: { trigger: string; level: RiskLevel; reason: string }[];
  /**
   * One level for each of the five attrition triggers, from the last resolved
   * year: low when a trigger is quiet. A level and a cause, never a chance or a date.
   */
  riskLevels: { trigger: AttritionTrigger; level: RiskLevel; reason: string | null }[];
  /** The imbalance from which each level begins, so no client decides a level itself. */
  riskScale: { level: RiskLevel; from: number }[];
  /**
   * The year the last cataclysm struck, or null if none has. Information
   * only: nothing about when, or whether, another will come.
   */
  lastCataclysmYear: number | null;
  /** Windfalls whose effect is still running. */
  activeWindfalls: { type: string; name: string; endsYear: number }[];
  risks: {
    /** True when the food in store would not feed the living for one year. */
    foodReserveLow: boolean;
  };
  knowledge: number;
  stability: { value: number; max: number };
  /** The political structure, the three scales and the strain on it. */
  politics: PoliticsView;
  /** The world before this one, if this is not the first. */
  previousWorld: { number: number; yearsLasted: number; furthestEra: number; cause: string } | null;
  yearStartedAt: Date;
  tickRunning: boolean;
  population: { living: number; cap: number };
  queueLength: number;
  /** Discovered regions with how many live in each. */
  regions: { id: number; name: string; terrain: string; capacity: number; population: number }[];
  /** The most recent resolved years, oldest first. */
  history: YearTotals[];
}

/** The public state of the active world, or null when there is none. */
export async function loadDashboard(
  db: Database,
  ruleset: Ruleset,
  historyYears: number,
): Promise<Dashboard | null> {
  const world = await activeWorld(db);
  if (!world) return null;

  const regionRows = await db
    .select({
      id: regions.id,
      name: regions.name,
      terrain: regions.terrain,
      capacity: regions.capacity,
      // Written out by hand: inside a select list the query builder drops the
      // table names, which would compare the subquery's columns with each other.
      population: sql<number>`(
        select count(*)::int from characters as resident
        where resident.region_id = "regions"."id" and resident.died_year is null
      )`,
    })
    .from(regions)
    .where(and(eq(regions.worldId, world.id), eq(regions.discovered, true)))
    .orderBy(regions.id);

  const recent = await db
    .select({
      year: yearResults.year,
      summary: yearResults.summary,
      resolvedAt: yearResults.resolvedAt,
    })
    .from(yearResults)
    .where(eq(yearResults.worldId, world.id))
    .orderBy(desc(yearResults.year))
    .limit(historyYears);

  const [reserve] = await db
    .select({ total: sql<number>`coalesce(sum(${regions.foodReserve}), 0)::float8` })
    .from(regions)
    .where(and(eq(regions.worldId, world.id), eq(regions.discovered, true)));

  const [previous] = await db
    .select({ number: worlds.number, finalRecord: worlds.finalRecord })
    .from(worlds)
    .where(and(eq(worlds.status, "ended"), lt(worlds.number, world.number)))
    .orderBy(desc(worlds.number))
    .limit(1);
  const record = (previous?.finalRecord ?? null) as {
    years_lasted?: number;
    furthest_era?: number;
    cause?: string;
  } | null;

  const living = await livingCount(db, world.id);
  const foodReserve = reserve?.total ?? 0;
  const lastAttrition = (
    recent[0]?.summary as {
      attrition?: {
        risks?: Dashboard["warnings"];
        levels?: Partial<Record<AttritionTrigger, RiskLevel>>;
      };
    } | null
  )?.attrition;
  const modifiers = await loadModifiers(db, world.id, world.year);
  const { elevatedFrom, highFrom, severeFrom } = ruleset.attrition;

  return {
    world: { id: world.id, number: world.number, year: world.year, era: world.era },
    foodReserve,
    risks: { foodReserveLow: foodReserve < living * ruleset.stoneAge.foodPerPerson },
    warnings: lastAttrition?.risks ?? [],
    riskLevels: ATTRITION_TRIGGERS.map((trigger) => {
      const active = lastAttrition?.risks?.find((risk) => risk.trigger === trigger);
      return {
        trigger,
        level: lastAttrition?.levels?.[trigger] ?? active?.level ?? "low",
        reason: active?.reason ?? null,
      };
    }),
    riskScale: [
      { level: "low", from: 0 },
      { level: "elevated", from: elevatedFrom },
      { level: "high", from: highFrom },
      { level: "severe", from: severeFrom },
    ],
    lastCataclysmYear: world.lastCataclysmYear,
    activeWindfalls: modifiers
      .filter((modifier) => modifier.source === "windfall" && isActive(modifier, world.year))
      .map((modifier) => ({
        type: modifier.type,
        name: WINDFALL_NAMES[modifier.type as WindfallType] ?? modifier.type,
        endsYear: modifier.endsYear,
      })),
    knowledge: world.knowledge,
    stability: { value: world.stability, max: ruleset.stability.max },
    politics: politicsView(world, recent[0]?.summary ?? null, ruleset),
    previousWorld:
      previous && record
        ? {
            number: previous.number,
            yearsLasted: record.years_lasted ?? 0,
            furthestEra: record.furthest_era ?? 1,
            cause: record.cause ?? "unknown",
          }
        : null,
    yearStartedAt: recent[0]?.resolvedAt ?? world.startedAt,
    tickRunning: await isTickRunning(db, world),
    // The cap as it stands this year: lasting effects can raise or lower it.
    population: {
      living,
      cap: currentPopulationCap(
        {
          world: { ...world, seed: 0, outputMultiplier: 1, outputPenaltyUntilYear: null },
          modifiers,
        },
        ruleset,
      ),
    },
    queueLength: await queueLength(db, world.id),
    regions: regionRows,
    history: recent.map(totalsOf).reverse(),
  };
}

export type QueueStanding =
  | {
      status: "queued";
      lineage: { name: string };
      world: { number: number; year: number; era: number };
      yearStartedAt: Date;
      tickRunning: boolean;
      /** 1 is the front of the line. */
      position: number;
      queueLength: number;
      joinedAt: Date;
      /**
       * An estimate of the year this place will be born, assuming nobody dies
       * and nobody else joins. Null when the world has no room in sight.
       */
      projectedBirthYear: number | null;
      population: { living: number; cap: number };
      /** The most ever alive at once. */
      peakLiving: number;
      /** The lineage's most recent life in this world, if it has had one. */
      lastLife: { bornYear: number; diedYear: number; causeOfDeath: string } | null;
    }
  /** The user has a living character: they belong on the turn screen. */
  | { status: "living" }
  /** The user has no lineage yet. */
  | { status: "no_lineage" }
  /** Named, but neither living nor queued: there is no active world to wait for. */
  | { status: "not_queued" };

/** Where a user stands in the active world's queue. */
export async function loadQueueStanding(
  db: Database,
  userId: number,
  ruleset: Ruleset,
): Promise<QueueStanding> {
  const [lineage] = await db
    .select({ id: lineages.id, name: lineages.name })
    .from(lineages)
    .where(eq(lineages.userId, userId))
    .limit(1);
  if (!lineage) return { status: "no_lineage" };

  const [alive] = await db
    .select({ id: characters.id })
    .from(characters)
    .where(and(eq(characters.lineageId, lineage.id), isNull(characters.diedYear)))
    .limit(1);
  if (alive) return { status: "living" };

  const world = await activeWorld(db);
  if (!world) return { status: "not_queued" };

  const [entry] = await db
    .select({ id: queueEntries.id, joinedAt: queueEntries.joinedAt })
    .from(queueEntries)
    .where(and(eq(queueEntries.lineageId, lineage.id), eq(queueEntries.worldId, world.id)))
    .limit(1);
  if (!entry) return { status: "not_queued" };

  // First in, first out: by joining time, then by id for the same instant.
  const [ahead] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(queueEntries)
    .innerJoin(lineages, eq(lineages.id, queueEntries.lineageId))
    .where(
      and(
        eq(queueEntries.worldId, world.id),
        // Humans go before computer-run lineages, so only humans are ahead of one.
        eq(lineages.isBot, false),
        or(
          lt(queueEntries.joinedAt, entry.joinedAt),
          and(eq(queueEntries.joinedAt, entry.joinedAt), lt(queueEntries.id, entry.id)),
        ),
      ),
    );
  const position = (ahead?.count ?? 0) + 1;
  const length = await queueLength(db, world.id);
  const living = await livingCount(db, world.id);
  const cap = populationCap(ruleset, world.era, world.sizedFor);

  // Worked out now, from the present, so it is right for someone who joined a
  // moment ago as well as after a resolution. The next births are born in the
  // world's current year, when it resolves.
  const peak = await peakLiving(db, world.id);
  const projected = projectBirthYears(
    { queueLength: position, living, cap, nextYear: world.year, peakLiving: peak },
    ruleset,
  );

  const [last] = await db
    .select({
      bornYear: characters.bornYear,
      diedYear: characters.diedYear,
      causeOfDeath: characters.causeOfDeath,
    })
    .from(characters)
    .where(and(eq(characters.lineageId, lineage.id), eq(characters.worldId, world.id)))
    .orderBy(desc(characters.bornYear), desc(characters.id))
    .limit(1);

  return {
    status: "queued",
    lineage: { name: lineage.name },
    world: { number: world.number, year: world.year, era: world.era },
    yearStartedAt: await yearStart(db, world),
    tickRunning: await isTickRunning(db, world),
    position,
    queueLength: length,
    joinedAt: entry.joinedAt,
    projectedBirthYear: projected[position - 1] ?? null,
    population: { living, cap },
    peakLiving: peak,
    lastLife:
      last && last.diedYear !== null
        ? {
            bornYear: last.bornYear,
            diedYear: last.diedYear,
            causeOfDeath: last.causeOfDeath ?? "unknown",
          }
        : null,
  };
}

export type YearReview =
  | {
      status: "ok";
      world: { number: number; currentYear: number };
      totals: YearTotals;
      /** What the year was for this player. */
      you:
        | {
            /** Alive at the start of the year. `died` when the year killed them. */
            outcome: "lived" | "died";
            /** What they did: their own submission, or their default. */
            action: ActionType;
            /** False when the default was played because nothing was submitted. */
            submitted: boolean;
            goldEarned: number;
            /** Their own ledger for the year: what was earned, spent and lost, and why. */
            gold: { reason: string; amount: number }[];
            /**
             * This life's goals. Given for the latest year, and for a life that has
             * ended (its goals stopped there); null for an earlier year of a life
             * still going, because progress then is no longer known.
             */
            goals: GoalView[] | null;
            causeOfDeath: string | null;
            /** Their age at the start of the year. */
            age: number;
            /** How they answered that year's dilemma. Null if they did not, or there was none. */
            dilemmaAnswer: "a" | "b" | null;
            /**
             * Their own part in that year's die-off, if there was one: their
             * chance of death and their own roll. A roll below the chance is death.
             */
            survival: { risk: number; roll: number; died: boolean } | null;
          }
        /** Born when this year resolved. Their first turn is the year after. */
        | { outcome: "born" }
        /** Named, but not alive in this year: waiting in the queue. */
        | { outcome: "waiting" }
        /** Had not joined yet when this year resolved. */
        | { outcome: "not_playing" };
      /** The first and last years that can be reviewed. */
      firstYear: number;
      lastYear: number;
      /** The card that year was lived under, with a dilemma's published split. */
      situation: SituationView;
      /** That year's die-off, if there was one: its id, for the published calculation. */
      attritionEventId: number | null;
    }
  | { status: "no_world" }
  /** No year has been resolved yet, or the year asked for has not been. */
  | { status: "no_such_year"; lastYear: number | null };

/**
 * One resolved year from one player's point of view: what they did, what
 * became of them, and the world's totals. `year` defaults to the latest.
 */
export async function loadYearReview(
  db: Database,
  userId: number,
  year: number | null,
): Promise<YearReview> {
  const world = await activeWorld(db);
  if (!world) return { status: "no_world" };

  const [range] = await db
    .select({
      first: sql<number | null>`min(${yearResults.year})`,
      last: sql<number | null>`max(${yearResults.year})`,
    })
    .from(yearResults)
    .where(eq(yearResults.worldId, world.id));
  const lastYear = range?.last ?? null;
  if (lastYear === null) return { status: "no_such_year", lastYear: null };
  const wanted = year ?? lastYear;

  const [result] = await db
    .select({
      year: yearResults.year,
      summary: yearResults.summary,
      resolvedAt: yearResults.resolvedAt,
    })
    .from(yearResults)
    .where(and(eq(yearResults.worldId, world.id), eq(yearResults.year, wanted)))
    .limit(1);
  if (!result) return { status: "no_such_year", lastYear };
  const totals = totalsOf(result);

  const base = {
    status: "ok" as const,
    world: { number: world.number, currentYear: world.year },
    totals,
    firstYear: range?.first ?? lastYear,
    lastYear,
    // Every reviewed year has resolved, so its split may be shown.
    situation: await loadSituationView(db, { worldId: world.id, year: wanted, resolved: true }),
    attritionEventId: (await findAttritionEvent(db, world.id, wanted))?.id ?? null,
  };

  const [lineage] = await db
    .select({ id: lineages.id, createdAt: lineages.createdAt })
    .from(lineages)
    .where(eq(lineages.userId, userId))
    .limit(1);
  if (!lineage || lineage.createdAt > result.resolvedAt) {
    return { ...base, you: { outcome: "not_playing" } };
  }

  // The life that covers this year: born in or before it, and not dead before it.
  const [life] = await db
    .select({
      id: characters.id,
      bornYear: characters.bornYear,
      diedYear: characters.diedYear,
      causeOfDeath: characters.causeOfDeath,
      defaultAction: characters.defaultAction,
    })
    .from(characters)
    .where(
      and(
        eq(characters.lineageId, lineage.id),
        eq(characters.worldId, world.id),
        sql`${characters.bornYear} <= ${wanted}`,
        sql`(${characters.diedYear} is null or ${characters.diedYear} >= ${wanted})`,
      ),
    )
    // A life that ended this year comes before one that began in it.
    .orderBy(asc(characters.bornYear))
    .limit(1);

  if (!life) return { ...base, you: { outcome: "waiting" } };
  if (life.bornYear === wanted) return { ...base, you: { outcome: "born" } };

  // Their own action, and only theirs.
  const [action] = await db
    .select({ actionType: actions.actionType, dilemmaAnswer: actions.dilemmaAnswer })
    .from(actions)
    .where(and(eq(actions.characterId, life.id), eq(actions.year, wanted)))
    .limit(1);
  const died = life.diedYear === wanted;
  const mine = await ownSurvival(db, { worldId: world.id, year: wanted, characterId: life.id });
  const ledger = await loadGoldEntries(db, life.id, wanted);
  const goals =
    wanted === lastYear || life.diedYear !== null ? await loadGoalViews(db, life.id) : null;

  return {
    ...base,
    you: {
      outcome: died ? "died" : "lived",
      action: action?.actionType ?? life.defaultAction,
      submitted: !!action,
      // Straight from their ledger: everything gained in the year, whatever the reason.
      goldEarned: ledger.reduce((total, entry) => total + Math.max(entry.amount, 0), 0),
      gold: ledger,
      goals,
      causeOfDeath: died ? (life.causeOfDeath ?? "unknown") : null,
      age: wanted - life.bornYear,
      dilemmaAnswer: action?.dilemmaAnswer ?? null,
      survival: mine ? { risk: mine.risk, roll: mine.roll, died: mine.died } : null,
    },
  };
}

export interface TickHealth {
  world: { number: number; year: number } | null;
  /** When the current year began. Its deadline is counted from here. */
  yearStartedAt: Date | null;
  /** The record of resolving the current year, if it has been attempted. */
  currentRun: { status: "running" | "finished" | "failed"; startedAt: Date } | null;
  /** The most recent year that finished resolving. */
  lastResolved: { year: number; resolvedAt: Date } | null;
}

/** What a monitor needs to judge whether years are being resolved on time. */
export async function loadTickHealth(db: Database): Promise<TickHealth> {
  const world = await activeWorld(db);
  if (!world) return { world: null, yearStartedAt: null, currentRun: null, lastResolved: null };

  const [run] = await db
    .select({ status: tickRuns.status, startedAt: tickRuns.startedAt })
    .from(tickRuns)
    .where(and(eq(tickRuns.worldId, world.id), eq(tickRuns.year, world.year)))
    .limit(1);
  const [last] = await db
    .select({ year: yearResults.year, resolvedAt: yearResults.resolvedAt })
    .from(yearResults)
    .where(eq(yearResults.worldId, world.id))
    .orderBy(desc(yearResults.year))
    .limit(1);

  return {
    world: { number: world.number, year: world.year },
    yearStartedAt: last?.resolvedAt ?? world.startedAt,
    currentRun: run ?? null,
    lastResolved: last ?? null,
  };
}
