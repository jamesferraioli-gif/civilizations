/**
 * The state of one world during one year's resolution.
 *
 * The worker loads this from the database, the steps transform it, and the
 * worker saves the result. Steps never touch the database: they take a state
 * and return a state, so a year can be replayed anywhere from the same inputs.
 */

import type { YearAttrition } from "./attrition";

export const YEAR_ACTION_TYPES = ["work", "explore", "build", "rest", "learn", "migrate"] as const;
export type YearActionType = (typeof YEAR_ACTION_TYPES)[number];

export interface YearCharacter {
  id: number;
  lineageId: number;
  regionId: number;
  bornYear: number;
  gold: number;
  /**
   * Consecutive turns with nothing submitted, including this year if nothing
   * was submitted for it.
   */
  missedTurns: number;
  /** What the character does this year: what was submitted, or their default. */
  action: YearActionType;
  /** False when `action` is the default, played because nothing was submitted. */
  submitted: boolean;
  dilemmaAnswer: "a" | "b" | null;
  targetRegionId: number | null;
  targetProjectId: number | null;
  /** False once a step has killed the character this year. */
  alive: boolean;
  /** Set when `alive` becomes false. */
  causeOfDeath: string | null;
}

export interface YearRegion {
  id: number;
  name: string;
  terrain: string;
  capacity: number;
  discovered: boolean;
  foodReserve: number;
}

/** A lineage waiting to be born, in first-in first-out order. */
export interface YearQueueEntry {
  lineageId: number;
}

/** A character to be created when the year is saved. */
export interface YearBirth {
  lineageId: number;
  regionId: number;
}

/** A cataclysm, as it is recorded. */
export interface YearCataclysm {
  tier: "minor" | "major" | "extinction";
  type: string;
  /** The share of the living it was expected to take. */
  tollPct: number;
  /** The regions it struck. */
  regionIds: number[];
  /** How many years after it output stays reduced. */
  effectYears: number;
}

export interface YearState {
  world: {
    id: number;
    /** The year being resolved. */
    year: number;
    era: number;
    /** Root of every random roll in this world. */
    seed: number;
    /** Knowledge gathered so far, toward the next era. */
    knowledge: number;
    /** How well the civilization is holding together, from 0 to the ruleset's maximum. */
    stability: number;
    /** The year the last cataclysm struck, or null if none has. */
    lastCataclysmYear: number | null;
    /** What food output is multiplied by while a cataclysm's effect lasts. 1 when none does. */
    outputMultiplier: number;
    /** The last year the output multiplier applies to, or null when none does. */
    outputPenaltyUntilYear: number | null;
    /**
     * The first year resolved in the current era, or null if none has been yet.
     * A new age brings a baby boom for its first years.
     */
    eraStartedYear?: number | null;
    /**
     * The most ever alive at once in this world. Once it has reached the
     * open-door number, the world is grown up: a fall below it is a crisis, not
     * a fresh start, and recovery takes the ordinary slow way.
     */
    peakLiving?: number;
  };
  regions: readonly YearRegion[];
  /** Everyone who was alive when the year began. Steps mark deaths; nobody is removed. */
  characters: readonly YearCharacter[];
  /** Lineages waiting to be born, first in line first. */
  queue: readonly YearQueueEntry[];
  /** Births decided this year. The lineages named here leave the queue. */
  births: readonly YearBirth[];
  /** The cataclysm that struck this year, if one did. Saved as its own record. */
  cataclysm?: YearCataclysm | null;
  /** This year's attrition die-off, if there was one. Saved as its own record. */
  attrition?: YearAttrition | null;
  /**
   * What each step wants recorded in the year's public result, keyed by the
   * step's name. Actions are blind: never put an individual's choice here.
   */
  summary: Readonly<Record<string, unknown>>;
}

/** The characters still alive at this point in the year. */
export function livingCharacters(state: YearState): YearCharacter[] {
  return state.characters.filter((character) => character.alive);
}

/**
 * Marks characters dead. Someone already dead stays dead of their first cause,
 * so a later step can never kill, or re-label, a character an earlier step took.
 */
export function killCharacters(state: YearState, ids: Iterable<number>, cause: string): YearState {
  const doomed = new Set(ids);
  return {
    ...state,
    characters: state.characters.map((character) =>
      character.alive && doomed.has(character.id)
        ? { ...character, alive: false, causeOfDeath: cause }
        : character,
    ),
  };
}

/** Records a step's contribution to the year's public result. */
export function withSummary(state: YearState, key: string, value: unknown): YearState {
  return { ...state, summary: { ...state.summary, [key]: value } };
}
