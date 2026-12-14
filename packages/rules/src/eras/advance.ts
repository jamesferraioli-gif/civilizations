import type { Ruleset } from "../ruleset/schema";
import { worldScale } from "../year/births";
import type { YearStepHandler } from "../year/pipeline";
import { type YearState, livingCharacters, withSummary } from "../year/state";
import type { EraDef } from "./schema";
import { eraOf, getEra } from "./table";
import { type EraRiskLevel, prospectLevel, syncScore } from "./transition";

/**
 * Entering the next era.
 *
 * A civilization advances when three conditions hold in the same year: it has
 * gathered the knowledge the next era needs, enough of its people hold that
 * era's gateway skill, and the present era has lasted its minimum number of
 * years. Nothing is remembered from one year to the next: a condition met last
 * year and lost since does not count.
 *
 * It is checked after the year's births and before its die-offs, so those born
 * this year are counted among the population.
 */

export const ADVANCEMENT_CONDITIONS = ["knowledge", "gateway", "years"] as const;
export type AdvancementCondition = (typeof ADVANCEMENT_CONDITIONS)[number];

export interface ConditionCheck {
  met: boolean;
  /** What the civilization has, and what it needs. */
  have: number;
  need: number;
}

export interface AdvancementCheck {
  /** advance: all three hold. hold: at least one does not. last: there is no next era. */
  decision: "advance" | "hold" | "last";
  /** The era that would be entered. Null in the last era. */
  next: EraDef | null;
  conditions: Record<AdvancementCondition, ConditionCheck>;
  /** The conditions that do not hold. Empty when advancing. */
  failed: AdvancementCondition[];
  /** True when the next era is one this world has held before. */
  reclimb: boolean;
}

/** Years the present era has lasted, counting the year being resolved. */
export function yearsInEra(world: YearState["world"]): number {
  return Math.max(world.year - (world.eraStartedYear ?? 1) + 1, 0);
}

/**
 * The share of the population holding a skill, counting this year's newborns
 * among the population. They hold nothing yet, so they can only lower it.
 */
export function populationShare(state: YearState, skillId: string | null): number {
  const living = livingCharacters(state);
  const population = living.length + state.births.length;
  if (!skillId || population === 0) return 0;
  return living.filter((character) => character.skillId === skillId).length / population;
}

const NOTHING: ConditionCheck = { met: false, have: 0, need: 0 };

/** How many are alive, and how many hold each skill. Enough to check an era without every person. */
export interface SkillCounts {
  /** The living, with this year's newborns. */
  population: number;
  holders: (skillId: string) => number;
}

/** The counts for a year being resolved. */
export function skillCounts(state: YearState, withBirths: boolean): SkillCounts {
  const living = livingCharacters(state);
  const bySkill = new Map<string, number>();
  for (const character of living) {
    if (!character.skillId) continue;
    bySkill.set(character.skillId, (bySkill.get(character.skillId) ?? 0) + 1);
  }
  return {
    population: living.length + (withBirths ? state.births.length : 0),
    holders: (skillId) => bySkill.get(skillId) ?? 0,
  };
}

/** Checks the three conditions. Pure: it changes nothing. */
export function checkAdvancement(state: YearState, ruleset: Ruleset): AdvancementCheck {
  return advancementFor(state.world, state, skillCounts(state, true), ruleset);
}

/** The same check from counts alone, for the public era display. */
export function advancementFor(
  world: YearState["world"],
  source: Pick<YearState, "eras"> | null,
  counts: SkillCounts,
  ruleset: Ruleset,
): AdvancementCheck {
  const current = eraOf(source, world.era);
  const next = getEra(source, world.era + 1) ?? null;
  if (!next) {
    return {
      decision: "last",
      next: null,
      conditions: { knowledge: NOTHING, gateway: NOTHING, years: NOTHING },
      failed: [],
      reclimb: false,
    };
  }
  // An era held before is regained without waiting out the whole of this one.
  const reclimb = next.number <= (world.highestEra ?? world.era);
  const needKnowledge = next.knowledgeTarget * worldScale(ruleset, world.sizedFor);
  const shareHeld =
    next.gatewaySkillId && counts.population > 0
      ? counts.holders(next.gatewaySkillId) / counts.population
      : 0;
  const needYears = reclimb
    ? Math.min(ruleset.eras.regression.reclimbMinYears, current.minYears)
    : current.minYears;
  const lasted = yearsInEra(world);
  const conditions: Record<AdvancementCondition, ConditionCheck> = {
    knowledge: {
      met: world.knowledge >= needKnowledge,
      have: world.knowledge,
      need: needKnowledge,
    },
    gateway: { met: shareHeld >= next.gatewayShare, have: shareHeld, need: next.gatewayShare },
    years: { met: lasted >= needYears, have: lasted, need: needYears },
  };
  const failed = ADVANCEMENT_CONDITIONS.filter((condition) => !conditions[condition].met);
  return {
    decision: failed.length === 0 ? "advance" : "hold",
    next,
    conditions,
    failed,
    reclimb,
  };
}

/**
 * Enters the next era: exactly one, never more. The transition opens in the
 * same year, with the synchrony of the gateway skill's adoption fixed as it
 * stands today.
 */
export function advanceEra(state: YearState, next: EraDef, ruleset: Ruleset): YearState {
  const { world } = state;
  return {
    ...state,
    world: {
      ...world,
      era: next.number,
      eraStartedYear: world.year,
      highestEra: Math.max(world.highestEra ?? world.era, next.number),
      transition: {
        startYear: world.year,
        era: next.number,
        syncScore: syncScore(state, next.gatewaySkillId, ruleset),
      },
      // A new era starts with a clean record against its own floor.
      yearsBelowFloor: 0,
    },
  };
}

/** What the year's public result says about the era. Totals and shares only. */
export interface EraSummary {
  /** The era the year ended in. */
  number: number;
  name: string;
  decision: AdvancementCheck["decision"];
  /** The era being worked toward. Null in the last era. */
  next: { number: number; name: string; gatewaySkillId: string | null } | null;
  conditions: Record<AdvancementCondition, ConditionCheck>;
  failed: AdvancementCondition[];
  reclimb: boolean;
  /** Set in the year an era begins. */
  advanced: { from: string; to: string; risk: string } | null;
  /** How risky entering the next era would be if it began today. A word, never a date. */
  prospect: EraRiskLevel | null;
}

/** Step 3 of the year: after births, before die-offs. */
export const eraCheck: YearStepHandler = {
  name: "eraCheck",
  run(state, { ruleset }): YearState {
    if (livingCharacters(state).length === 0) return state;
    const check = checkAdvancement(state, ruleset);
    const from = eraOf(state, state.world.era);
    const advancing = check.decision === "advance" && check.next !== null;
    const after = advancing ? advanceEra(state, check.next!, ruleset) : state;
    const now = eraOf(after, after.world.era);
    const summary: EraSummary = {
      number: now.number,
      name: now.name,
      decision: check.decision,
      next: check.next
        ? {
            number: check.next.number,
            name: check.next.name,
            gatewaySkillId: check.next.gatewaySkillId,
          }
        : null,
      conditions: check.conditions,
      failed: check.failed,
      reclimb: check.reclimb,
      advanced: advancing ? { from: from.name, to: now.name, risk: now.transitionRisk } : null,
      prospect: check.next && !advancing ? prospectLevel(state, check.next, ruleset) : null,
    };
    return withSummary(after, "eraProgress", summary);
  },
};
