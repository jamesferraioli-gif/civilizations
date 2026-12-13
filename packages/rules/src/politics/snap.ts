import type { Rng } from "../rng";
import type { Ruleset } from "../ruleset/schema";
import { indexSkills } from "../skills/effects";
import { type YearState, livingCharacters } from "../year/state";
import { INSTITUTION_SKILLS, WEAPON_TAGS } from "./catalogue";
import type { PoliticsState, SnapOutcome } from "./schema";

/**
 * When a structure breaks, and how badly.
 *
 * A strained structure has a chance of breaking each year, larger the further
 * past its limits it is. There is never a date. How the break ends depends only
 * on the state of the society at that moment: hunger, how long the pressure has
 * built, stability, weapons, institutions, turnout and timing. It never depends
 * on which structure is breaking or which way the society is swinging.
 */

/** A strained structure's chance of breaking this year. 0 with no strain. */
export function snapChance(strain: number, ruleset: Ruleset): number {
  if (strain <= 0) return 0;
  const { baseChance, growth, maxChance } = ruleset.politics.snap;
  return Math.min(baseChance + growth * strain, maxChance);
}

/** What decides how a break ends. Each from 0 to 1. Nothing names a structure. */
export interface SeverityFactors {
  /** Food missing this year, or a thin store. A full granary is 0. */
  hunger: number;
  /** How long and how far the structure has been strained. */
  pressure: number;
  /** How far stability is below its maximum. */
  instability: number;
  /** How armed the society is. */
  weapons: number;
  /** 1 soon after a cataclysm or in the first years of an era. */
  timing: number;
  /** How strong its institutions are. This one calms. */
  institutions: number;
  /** Share who turned up. This one calms. */
  turnout: number;
}

const share = (value: number) => Math.min(Math.max(value, 0), 1);

/** Reads the severity factors from the year's state, after the tally. */
export function severityFactors(
  state: YearState,
  politics: Pick<PoliticsState, "strain" | "strainYears" | "turnout">,
  ruleset: Ruleset,
): SeverityFactors {
  const {
    thinStoreWeight,
    pressureYearsFull,
    weaponsFull,
    institutionsFull,
    recentCataclysmYears,
    newEraYears,
  } = ruleset.politics.severity;
  const living = livingCharacters(state);
  const skills = indexSkills(state.skills);
  const count = (test: (skillId: string) => boolean) =>
    living.filter((character) => !!character.skillId && test(character.skillId)).length;
  const people = Math.max(living.length, 1);

  const need = living.length * ruleset.stoneAge.foodPerPerson;
  const food = (state.summary.tally as { food?: { shortfall?: number } } | undefined)?.food;
  const reserve = state.regions.reduce((total, region) => total + region.foodReserve, 0);
  const missing = need > 0 ? share((food?.shortfall ?? 0) / need) : 0;
  // A year of food in store is a full granary; less than that counts toward hunger.
  const thin = need > 0 ? share(1 - reserve / need) : 0;

  const { year, lastCataclysmYear, eraStartedYear } = state.world;
  const afterCataclysm =
    lastCataclysmYear !== null && year - lastCataclysmYear <= recentCataclysmYears;
  const newEra =
    eraStartedYear !== null && eraStartedYear !== undefined && year - eraStartedYear < newEraYears;
  // The first era is nobody's transition.
  const inTransition = newEra && state.world.era > 1;

  return {
    hunger: Math.max(missing, thin * thinStoreWeight),
    pressure: share(politics.strain) * share(politics.strainYears / pressureYearsFull),
    instability: share(1 - state.world.stability / ruleset.stability.max),
    weapons: share(
      count((id) => (skills.get(id)?.riskTags ?? []).some((tag) => WEAPON_TAGS.includes(tag))) /
        people /
        weaponsFull,
    ),
    timing: afterCataclysm || inTransition ? 1 : 0,
    institutions: share(count((id) => INSTITUTION_SKILLS.includes(id)) / people / institutionsFull),
    turnout: share(politics.turnout),
  };
}

/**
 * Severity from 0 to 1. What makes a break worse is added up, each by its
 * weight, against the total that counts as the worst there is; one thing going
 * wrong gives a mild break, and the worst needs several at once. Strong
 * institutions and turnout then reduce it.
 */
export function severityScore(factors: SeverityFactors, ruleset: Ruleset): number {
  const {
    hungerWeight,
    pressureWeight,
    instabilityWeight,
    weaponsWeight,
    timingWeight,
    fullAt,
    institutionsCalm,
    turnoutCalm,
  } = ruleset.politics.severity;
  const raw =
    (hungerWeight * factors.hunger +
      pressureWeight * factors.pressure +
      instabilityWeight * factors.instability +
      weaponsWeight * factors.weapons +
      timingWeight * factors.timing) /
    fullAt;
  return share(
    share(raw) *
      (1 - institutionsCalm * factors.institutions) *
      (1 - turnoutCalm * factors.turnout),
  );
}

/** The outcome for a severity and a roll of luck. Most breaks are mild. */
export function snapOutcome(score: number, luck: number, ruleset: Ruleset): SnapOutcome {
  const { luckShare, unrestFrom, civilWarFrom, collapseFrom } = ruleset.politics.severity;
  const index = score * (1 - luckShare) + share(luck) * luckShare;
  if (index >= collapseFrom) return "collapse";
  if (index >= civilWarFrom) return "civil_war";
  if (index >= unrestFrom) return "unrest";
  return "peaceful";
}

export interface SnapRoll {
  outcome: SnapOutcome;
  /** The share of the living it is expected to take, before the year's cap. */
  toll: number;
  score: number;
}

/** Rolls how a break ends. One stream for the outcome's luck, one for its toll. */
export function rollSnap(
  factors: SeverityFactors,
  ruleset: Ruleset,
  stream: (key: string) => Rng,
): SnapRoll {
  const score = severityScore(factors, ruleset);
  const outcome = snapOutcome(score, stream("snap-luck").next(), ruleset);
  const { tollMin, tollMax } = ruleset.politics.outcomes[outcome];
  return { outcome, toll: tollMin + stream("snap-toll").next() * (tollMax - tollMin), score };
}

/**
 * The most a break may still take this year, as a share of those now living.
 * Everything that kills in one year, taken together, stays under the stacking
 * cap, counted against those alive when the year began.
 */
export function tollWithinCap(toll: number, state: YearState, ruleset: Ruleset): number {
  const began = state.characters.length;
  const living = livingCharacters(state).length;
  if (began === 0 || living === 0) return 0;
  const room = Math.max(ruleset.attrition.stackingCap * began - (began - living), 0);
  return Math.min(toll, room / living);
}
