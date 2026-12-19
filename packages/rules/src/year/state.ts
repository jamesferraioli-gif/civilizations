/**
 * The state of one world during one year's resolution.
 *
 * The worker loads this from the database, the steps transform it, and the
 * worker saves the result. Steps never touch the database: they take a state
 * and return a state, so a year can be replayed anywhere from the same inputs.
 */

import type { EraDef } from "../eras/schema";
import type { GoalDef, GoalProgress, GoalUpdate } from "../goals/schema";
import type { GoldEntry } from "../gold";
import type { PoliticsState } from "../politics/schema";
import type { LearnMode } from "../skills/learn";
import type { SkillDef } from "../skills/schema";
import type { DilemmaEffect, SituationKind } from "../situations/schema";
import type { YearAttrition } from "./attrition";
import type { ActiveModifier } from "./modifiers";
import type { YearProject, YearProjectLabour } from "../projects/schema";
import type { NewRegion } from "../regions/engine";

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
  /** The skill held when the year began, by catalogue id. Null or missing: none. */
  skillId?: string | null;
  /** The year the present skill was first learned. Null or missing: not known. */
  skillSinceYear?: number | null;
  /** 0 with no skill; 1 when first learned; one more for each upgrade. */
  skillLevel?: number;
  /** The first year this character may learn. Missing: no childhood lock. */
  learnFromYear?: number;
  /** What a Learn action is aimed at. Null or missing: nothing. */
  learn?: { skillId: string; mode: LearnMode } | null;
  /** When the action was submitted, in milliseconds. Settles who was first. */
  submittedAt?: number | null;
  /** This life's personal goals and how far each has got. */
  goals?: readonly GoalProgress[];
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
  /** Its place on the map. Missing: the middle, where the homeland is. */
  mapX?: number;
  mapY?: number;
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

/** A discovery made by exploring this year. */
export interface YearDiscovery {
  characterId: number;
  lineageId: number;
  /** What it found: something learned, or somewhere new. */
  kind: "knowledge" | "region";
}

/** A skill learned or upgraded when the year closed. */
export interface YearLearned {
  characterId: number;
  lineageId: number;
  skillId: string;
  mode: LearnMode;
  /** The level now held. */
  level: number;
  cost: number;
}

/** A transition into an era, from the year the era began until its die-off comes. */
export interface EraTransition {
  /** The year the era began. */
  startYear: number;
  /** The era being entered. */
  era: number;
  /**
   * How synchronised the gateway skill's adoption was, from 0 (taken up over
   * many years) to 1 (everyone at once). Fixed when the era begins.
   */
  syncScore: number;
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
    /**
     * How many characters have learned each skill in this world before this
     * year, by skill id. For "among the first hundred" goals.
     */
    learnedBefore?: Readonly<Record<string, number>>;
    /**
     * The political structure and where the three scales sit. Missing or null:
     * the world has no politics, and nothing political changes any number.
     */
    politics?: PoliticsState | null;
    /**
     * The number of people this world was sized for when it opened after a
     * wipe-out. Missing or null: a world of the ordinary size.
     */
    sizedFor?: number | null;
    /**
     * The transition into the current era, while its die-off has not yet come.
     * Null or missing: no transition is in progress. It holds no date for the
     * die-off: there is none.
     */
    transition?: EraTransition | null;
    /** Years in a row the civilization has been below its era's upkeep floor. */
    yearsBelowFloor?: number;
    /** How many times this world has fallen back an era. */
    regressionCount?: number;
    /** The furthest era this world has reached. */
    highestEra?: number;
    /**
     * Industrial output added up since the Industrial era began, as shares of
     * the living, year on year. The Present era's climate stress reads it.
     */
    accumulatedIndustry?: number;
    /** How many were alive at the end of each recent year, newest first. Collapse is measured against the most. */
    recentLiving?: readonly number[];
    /** True once a Library stands: knowledge is kept through a fall. No project exists yet. */
    hasLibrary?: boolean;
    /**
     * Cataclysms due in the next few years, as things stand. Private: only the
     * holders of a skill that warns of an event may be told of it.
     */
    warnedEvents?: readonly { year: number; type: string; tier: string }[];
  };
  /** Shared projects open to Build this year. Missing: there are none to build. */
  projects?: { open: number };
  /**
   * Every shared project of this world, in a fixed order. Missing: the world
   * has no projects, and nothing about them changes any number.
   */
  projectList?: readonly YearProject[];
  /** Labour put into projects this year, by project and lineage. Saved with the year. */
  projectLabour?: readonly YearProjectLabour[];
  /** The era table. Missing or empty: the built-in table. */
  eras?: readonly EraDef[];
  /** Other worlds the civilization has settled. Missing: one planet, nobody off it. */
  planets?: { offWorldShare: number; settlements: number; ships: number };
  /** The skill catalogue. Missing or empty: no skill does anything. */
  skills?: readonly SkillDef[];
  /** The goal catalogue, for judging progress. */
  goalCatalogue?: readonly GoalDef[];
  /**
   * What this year's situation changes, as four multipliers. Missing: a year
   * with no condition. See situations/effects.ts.
   */
  conditions?: {
    /** What all food grown is multiplied by. Harsh winter: below 1. */
    foodMultiplier?: number;
    /** What Work's food is multiplied by. Herd migration: above 1. */
    workMultiplier?: number;
    /** What the chance of a discovery is multiplied by. Clear skies: 2. */
    discoveryMultiplier?: number;
    /** What a rester's danger in a die-off is multiplied by. Below 1 protects. */
    restRiskMultiplier?: number;
  };
  /**
   * This year's situation card, when there is one. Its text is not needed to
   * resolve a year; a dilemma's two sides are.
   */
  situation?: {
    id: number;
    key: string;
    kind: SituationKind;
    dilemmaEffect?: DilemmaEffect;
    /** The card's words, carried through so the year's result can name it. */
    title?: string;
    answers?: { a: string; b: string };
  } | null;
  /**
   * This year's dilemma: which answer was for the common good, and, once it
   * has been resolved, which answer carried (null for a tie or no answers).
   */
  dilemma?: { commonGood: "a" | "b"; carried: "a" | "b" | null } | null;
  /**
   * Lasting effects, from past years and from this one. Those begun this year
   * are saved with it. See modifiers.ts.
   */
  modifiers?: readonly ActiveModifier[];
  /** The windfall that came this year, if one did. Saved as its own record. */
  windfall?: { type: string; endsYear: number } | null;
  /** Characters whose labour or gold went into a project finished this year. */
  projectContributors?: readonly number[];
  /** Discoveries made this year. */
  discoveries?: readonly YearDiscovery[];
  /** Skills learned and upgraded when the year closed. */
  learned?: readonly YearLearned[];
  /** Changes to personal goals this year. */
  goalUpdates?: readonly GoalUpdate[];
  /** Every movement of gold this year. The balance on each character already includes them. */
  goldEntries?: readonly GoldEntry[];
  regions: readonly YearRegion[];
  /** Which regions border which, as pairs of region ids. Missing: none do. */
  regionLinks?: readonly (readonly [number, number])[];
  /** Regions found this year, to be created when the year is saved. */
  newRegions?: readonly NewRegion[];
  /**
   * The share of its food each region went without this year, by region id.
   * Private to the year's own steps: hunger falls where the food ran out.
   */
  regionHunger?: ReadonlyMap<number, number>;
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
