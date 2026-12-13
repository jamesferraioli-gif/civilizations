import type { TurnGoal } from "./turn";
/** Shapes of the world endpoints. The API is the single source of truth for all of it. */

export interface YearTotals {
  year: number;
  resolved_at: string;
  population_start: number;
  births: number;
  deaths: number;
  population_end: number;
  deaths_by_cause: Record<string, number>;
  /** Null for a year resolved before food was tallied. */
  food: { produced: number; consumed: number; shortfall: number; reserve: number } | null;
  /** True when that year's food in store would not have fed the living for a year. */
  food_reserve_low: boolean;
  /** The cataclysm that struck that year, if one did. */
  cataclysm: { type: string; name: string; tier: string } | null;
  /** Why the year went as it did, in plain sentences. Missing from an older API. */
  reasons?: string[];
}

const TIER_WORDS: Record<string, string> = {
  minor: "minor",
  major: "major",
  extinction: "extinction-level",
};

/** "A great flood struck (major)." */
export function cataclysmText(cataclysm: { name: string; tier: string }): string {
  const name = cataclysm.name.charAt(0).toLowerCase() + cataclysm.name.slice(1);
  const article = /^[aeiou]/.test(name) ? "An" : "A";
  return `${article} ${name} struck (${TIER_WORDS[cataclysm.tier] ?? cataclysm.tier}).`;
}

/** Food to one decimal place at most: 12, 12.5. */
export const foodText = (amount: number) =>
  amount.toLocaleString("en", { maximumFractionDigits: 1 });

/** One of the three public scales. Neither end is the good one. */
export interface PoliticalScale {
  id: "power" | "economy" | "rule";
  /** From -1 (the low end) to 1 (the high end). */
  value: number;
  low: string;
  high: string;
}

/** The political structure nobody chose, the scales it follows from, and the strain on it. */
export interface Politics {
  structure: {
    id: string;
    name: string;
    since_year: number;
    strengths: string[];
    costs: string[];
  };
  scales: PoliticalScale[];
  /** Share who submitted a turn last year. Null before any year has been resolved. */
  turnout: number | null;
  strain: { level: "none" | "elevated" | "high"; reason: string | null };
  /** False while no structure can break. */
  can_break: boolean;
  readings: string[];
}

/** GET /api/world/dashboard. Public: totals only. */
export interface Dashboard {
  server_now: string;
  world: { number: number; year: number; era: number };
  deadline_at: string;
  resolving: boolean;
  population: { living: number; cap: number };
  queue: { length: number };
  food: { reserve: number };
  /** Risk indicators the civilization can act on. */
  risks: { food_reserve_low: boolean };
  /** Attrition warning signs from the last year: level and cause, never a date. */
  warnings?: { trigger: string; level: "low" | "elevated" | "high"; reason: string }[];
  knowledge: number;
  stability: { value: number; max: number };
  /** The political structure. Missing from an older server. */
  politics?: Politics;
  previous_world: {
    number: number;
    years_lasted: number;
    furthest_era: number;
    cause: string;
  } | null;
  regions: { id: number; name: string; terrain: string; capacity: number; population: number }[];
  last_year: YearTotals | null;
  history: { year: number; population_end: number; births: number; deaths: number }[];
}

/** GET /api/me/queue. */
export interface QueueStanding {
  server_now: string;
  world: { number: number; year: number; era: number };
  deadline_at: string;
  resolving: boolean;
  lineage: { name: string };
  queue: {
    position: number;
    length: number;
    joined_at: string;
    projected_birth_year: number | null;
    years_to_wait: number | null;
    is_estimate: true;
  };
  population: { living: number; cap: number };
  /** While the world is small nobody waits: POST /api/me/born starts a life now. */
  can_be_born_now?: boolean;
  last_life: {
    born_year: number;
    died_year: number;
    cause_of_death: string;
    years_lived: number;
  } | null;
}

/** GET /api/me/review. */
export interface YearReview {
  year: number;
  world: { number: number; current_year: number };
  you:
    | {
        outcome: "lived" | "died";
        action: { action_type: string; label: string };
        submitted: boolean;
        missed_turn: boolean;
        gold_earned: number;
        /** Their own ledger for the year. Missing from an older API. */
        gold?: { reason: string; amount: number }[];
        /** This life's goals. Null when progress in that year is no longer known. */
        goals?: TurnGoal[] | null;
        cause_of_death: string | null;
        age: number;
      }
    | { outcome: "born" | "waiting" | "not_playing" };
  world_year: YearTotals;
  previous_year: number | null;
  next_year: number | null;
}

/** "famine" -> "Famine", "old_age" -> "Old age". */
export function causeLabel(cause: string): string {
  if (cause === "attrition") return "A die-off";
  if (cause === "collapse") return "A collapse of order";
  const words = cause.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

/** Causes that do not read well as "3 of ...". */
const CAUSE_PHRASES: Record<string, string> = {
  attrition: "in a die-off",
  unrest: "in unrest",
  civil_war: "in a civil war",
  collapse: "in a collapse of order",
};

/** "2 of famine, 1 of sickness", largest first. Empty when nobody died. */
export function deathsByCauseText(causes: Record<string, number>): string {
  return Object.entries(causes)
    .sort(([, a], [, b]) => b - a)
    .map(([cause, count]) => `${count} ${CAUSE_PHRASES[cause] ?? `of ${cause.replace(/_/g, " ")}`}`)
    .join(", ");
}
