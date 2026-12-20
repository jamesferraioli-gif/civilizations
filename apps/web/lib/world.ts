import type { DilemmaSplit } from "./turn";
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
export const foodText = (amount: number) => Math.round(amount).toLocaleString("en");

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

export type RiskLevel = "low" | "elevated" | "high" | "severe";

/** One attrition trigger's level, as the server words it. */
export interface RiskReading {
  trigger: string;
  name: string;
  level: RiskLevel;
  /** "Low", "Raised", "High" or "Severe". */
  label: string;
  /** The cause, in plain words. Null while the trigger is quiet. */
  reason: string | null;
}

/** GET /api/attrition/:id. Public: one die-off's published calculation. */
export interface AttritionCalculation {
  id: number;
  world: { number: number };
  year: number;
  triggers: {
    trigger: string;
    name: string;
    active: boolean;
    fired: boolean;
    level: string;
    level_label: string;
    reason: string | null;
    expected_toll: number | null;
    note: string | null;
  }[];
  expected_toll: number;
  luck: number;
  relief: number;
  final_toll: number;
  living: number;
  deaths: number;
  weights: { factor: string; label: string; value: number; unit: "times" | "share" }[];
  chances: { average: number; highest: number; lowest: number; at_cap: number };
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
  warnings?: { trigger: string; level: RiskLevel; reason: string }[];
  /** Present only while a Planetary defence stands and has a meteor in sight. */
  meteor_warning?: { in_years: number };
  /** One level for each of the five attrition triggers. Missing from an older server. */
  risk_levels?: RiskReading[];
  /** The four levels in order, with the labels to show. Decided by the server. */
  risk_scale?: { level: RiskLevel; label: string; from: number }[];
  /** How long since a cataclysm last struck. Information only. Null when none has. */
  years_since_cataclysm?: number | null;
  /** Windfalls whose effect is still running. */
  windfalls?: { type: string; name: string; years_left: number }[];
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
  /**
   * Guesses made while waiting, and the foresight they have earned. Foresight and
   * what it is worth are shares of the line; `places_now` is what the reader's
   * share comes to against the line as it stands. Private to the reader.
   */
  predictions?: {
    foresight: number;
    foresight_cap: number;
    /** Left out by an API from before foresight became a share. */
    places_now?: number;
    worth: Record<PredictionKind, number>;
    window_years: number;
    this_year: Prediction | null;
    past: Prediction[];
  };
  /** While the world is small nobody waits: POST /api/me/born starts a life now. */
  can_be_born_now?: boolean;
  last_life: {
    born_year: number;
    died_year: number;
    cause_of_death: string;
    years_lived: number;
  } | null;
}

export type PredictionKind = "die_off_this_year" | "era_advance_within_10";

/** One guess made from the line. */
export interface Prediction {
  id: number;
  year: number;
  kind: PredictionKind;
  answer: boolean;
  resolved: boolean;
  correct: boolean | null;
  resolves_by_year: number;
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
  /** The card the year was lived under. Missing from an older server. */
  situation?: {
    kind: "quiet" | "condition" | "dilemma";
    title: string | null;
    body: string | null;
    effects: string[];
    dilemma: {
      options: { a: string | null; b: string | null };
      /** The reader's own answer. Nobody else's is ever sent. */
      your_answer: "a" | "b" | null;
      split: DilemmaSplit | null;
    } | null;
  };
  /** That year's die-off, if there was one, and the reader's own score against the cut-off. */
  die_off?: {
    id: number;
    you: { survival_score: number; cut_off: number; survived: boolean } | null;
  } | null;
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
  wipe_out: "when the civilization collapsed",
};

/** "2 of famine, 1 of sickness", largest first. Empty when nobody died. */
export function deathsByCauseText(causes: Record<string, number>): string {
  return Object.entries(causes)
    .sort(([, a], [, b]) => b - a)
    .map(([cause, count]) => `${count} ${CAUSE_PHRASES[cause] ?? `of ${cause.replace(/_/g, " ")}`}`)
    .join(", ");
}

/** A transition's risk, as a word. The game never gives a date, a countdown or a chance. */
export type EraRisk = "low" | "elevated" | "high" | "severe";

/** GET /api/world/era. Public: totals and shares only, nothing about any player. */
export interface EraProgress {
  year: number;
  era: { number: number; name: string };
  highest_era: number;
  regressions: number;
  /** One line: "Farming adoption at 68%, transition risk elevated". */
  summary: string;
  /** What the next era needs. Null in the last era. */
  next: {
    number: number;
    name: string;
    held_before: boolean;
    knowledge: { have: number; need: number; percent: number; met: boolean };
    gateway: { skill_id: string; skill: string; share: number; required: number; met: boolean };
    years: { in_era: number; minimum: number; met: boolean };
  } | null;
  transition:
    | { state: "none" }
    | {
        state: "in_progress";
        at_risk: string;
        risk: EraRisk;
        gateway: { skill: string; share: number } | null;
      };
  prospect: { at_risk: string; risk: EraRisk } | null;
  /** Null in the Stone Age, which has no floor. */
  upkeep: {
    status: "above" | "below";
    population: { have: number; need: number; margin: number };
    /** `margin` is in percentage points. */
    core_skills: { share: number; required: number; margin: number };
    years_below: number;
    years_to_fall: number;
    falls_to: string;
  } | null;
  /** The fewest people who can keep the civilization going. Null in the Stone Age. */
  collapse?: { line: number; living: number; recent_peak: number; margin: number } | null;
}
