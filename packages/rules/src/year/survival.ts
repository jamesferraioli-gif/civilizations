import type { Rng } from "../rng";
import type { Ruleset } from "../ruleset/schema";
import { NO_PROTECTION, indexSkills, skillProtection } from "../skills/effects";
import { politicalEffects } from "../politics/structures";
import { missedTurnMultiplier } from "./neglect";
import {
  type YearActionType,
  type YearCharacter,
  type YearState,
  killCharacters,
  livingCharacters,
} from "./state";

/**
 * Survival: turning a toll into who dies.
 *
 * A toll is the share of the living a die-off is expected to take. It becomes
 * one personal chance per character, and each character then gets their own
 * roll. So the number of deaths lands near the toll without matching it, nobody
 * is certain to die, and nobody is certain to survive.
 *
 * This decides who, never how many: the toll comes from whoever calls it.
 */

/** What causes a die-off. A cataclysm weighs luck more heavily than attrition does. */
export type Cause = "attrition" | "cataclysm";

/** What the scoring needs to know about one character. Nothing identifies the player. */
export interface SurvivalInput {
  id: number;
  action: YearActionType;
  /** Missed turns in a row, counting this year. */
  missedTurns: number;
  /** The region the character stands in when the year resolves. */
  regionId: number;
  /** The skill they hold, if any. */
  skillId: string | null;
  /** How far the skill is upgraded: 0 for none or the first level, 1 for the highest. */
  skillLevel: number;
  /** Resilience from their skill: 0 for none, 1 for the most any skill gives. */
  resilience: number;
  /** The causes their skill protects against. */
  riskTags?: readonly string[];
  /** What their exposure is multiplied by. Missing: 1. */
  exposure?: number;
  /** What their protection is multiplied by. Missing: 1. */
  protectionFactor?: number;
}

/**
 * The scoring inputs for everyone still alive. A character who migrates this
 * year is scored where they are going, not where they began. A skill counts
 * only while the world is in an era where it works.
 */
export function survivalInputs(state: YearState, ruleset?: Ruleset): SurvivalInput[] {
  const skills = indexSkills(state.skills);
  const effects = ruleset ? politicalEffects(state, ruleset) : null;
  return livingCharacters(state).map((character: YearCharacter) => {
    const protection =
      ruleset && character.skillId
        ? skillProtection(
            { skill: skills.get(character.skillId), level: character.skillLevel ?? 0 },
            state.world.era,
            ruleset,
          )
        : NO_PROTECTION;
    return {
      id: character.id,
      action: character.action,
      missedTurns: character.missedTurns,
      regionId:
        character.action === "migrate" && character.targetRegionId !== null
          ? character.targetRegionId
          : character.regionId,
      skillId: character.skillId ?? null,
      skillLevel: protection.level,
      resilience: protection.resilience,
      riskTags: protection.riskTags,
      // What the political structure makes of having a skill, or having none.
      ...(effects && effects.unskilledExposure !== 1 && !character.skillId
        ? { exposure: effects.unskilledExposure }
        : {}),
      ...(effects && effects.skillProtection !== 1
        ? { protectionFactor: effects.skillProtection }
        : {}),
    };
  });
}

export interface SurvivalOptions {
  /** Skills that protect against this cause. Holding one counts as relevant. */
  protectiveSkills?: readonly string[];
  /** What this die-off is: a skill tagged with any of these counts as relevant. */
  causeTags?: readonly string[];
  /** How much more dangerous each region is than normal, by region id. 1 where not given. */
  regionFactors?: ReadonlyMap<number, number>;
  /**
   * The least indiscriminate this die-off can be: 0 leaves it to the roll, 1
   * gives everyone the same chance. Set where a structure shares a loss evenly.
   */
  evenness?: number;
  /**
   * What a rester's danger is multiplied by this year, from the year's
   * condition. Below 1: Rest protects more than usual. Missing: 1.
   */
  restRiskMultiplier?: number;
}

/** How one character's chance was arrived at. Every factor that weighed is here. */
export interface FactorBreakdown {
  id: number;
  /** 1 for Work, Build, Learn and Migrate. Lower for Rest, higher for Explore. */
  actionFactor: number;
  /** 2 for each missed turn in a row, multiplied together. */
  missedTurnMultiplier: number;
  /** The region's own danger. */
  regionFactor: number;
  /** The share of risk removed by resilience, skill level and a relevant skill. */
  protection: { resilience: number; level: number; relevance: number; total: number };
  /** All the factors multiplied together: exposure compared with an unprepared worker. */
  weight: number;
  /** The weight after this die-off's luck has evened it out. */
  weightAfterLuck: number;
  /** The final chance of death. Never above the cap. */
  chance: number;
  /** True when the cap, not the weight, set the chance. */
  capped: boolean;
}

export interface SurvivalScores {
  cause: Cause;
  toll: number;
  /**
   * How indiscriminate this die-off was, drawn once for all of it: 0 weighs
   * personal risk in full, 1 gives everyone the same chance.
   */
  luckShare: number;
  /** One per character, in the order given. */
  scores: FactorBreakdown[];
}

/**
 * One death chance per character.
 *
 * Each character has a weight: their exposure compared with someone who worked,
 * has missed no turns and has no protection. The chances are the weights scaled
 * so that they add up to the toll times the number of characters, which makes
 * the expected number of deaths the toll. No chance goes above the ruleset's
 * cap; what the cap takes from the most exposed is shared among the rest.
 */
export function computeSurvivalScores(
  characters: readonly SurvivalInput[],
  toll: number,
  cause: Cause,
  ruleset: Ruleset,
  /** Draws how indiscriminate this die-off is. One number is always drawn. */
  rng: Rng,
  options: SurvivalOptions = {},
): SurvivalScores {
  const {
    restRiskModifier,
    exploreRiskModifier,
    probabilityCap: cap,
    probabilityFloor: floor,
  } = ruleset.risk;
  const { resilienceWeight, levelWeight, relevanceBonus, attritionLuckWeight } = ruleset.survival;
  const luckWeight =
    cause === "cataclysm" ? ruleset.cataclysm.indiscriminateShare : attritionLuckWeight;
  // Drawn evenly between nothing and twice the weight, so it averages the weight.
  const luckShare = Math.min(
    Math.max((luckWeight + luckWeight) * rng.next(), options.evenness ?? 0),
    1,
  );

  const share = (value: number) => Math.min(Math.max(value, 0), 1);
  const partial = characters.map((character) => {
    const actionFactor =
      character.action === "rest"
        ? Math.min(restRiskModifier * (options.restRiskMultiplier ?? 1), 1)
        : character.action === "explore"
          ? exploreRiskModifier
          : 1;
    const relevant =
      (character.skillId !== null &&
        (options.protectiveSkills ?? []).includes(character.skillId)) ||
      (character.riskTags ?? []).some((tag) => (options.causeTags ?? []).includes(tag));
    const protection = {
      resilience: resilienceWeight * share(character.resilience),
      level: levelWeight * share(character.skillLevel),
      relevance: relevant ? relevanceBonus : 0,
      total: 0,
    };
    protection.total = share(
      (protection.resilience + protection.level + protection.relevance) *
        (character.protectionFactor ?? 1),
    );
    const missed = missedTurnMultiplier(character.missedTurns, ruleset);
    const regionFactor = options.regionFactors?.get(character.regionId) ?? 1;
    return {
      id: character.id,
      actionFactor,
      missedTurnMultiplier: missed,
      regionFactor,
      protection,
      weight:
        actionFactor * (1 - protection.total) * missed * regionFactor * (character.exposure ?? 1),
    };
  });

  const count = partial.length;
  const mean = count > 0 ? partial.reduce((total, entry) => total + entry.weight, 0) / count : 0;
  // Luck evens the weights out toward their average.
  const weights = partial.map((entry) => mean * luckShare + entry.weight * (1 - luckShare));

  const target = share(toll) * count;
  const capped = new Array<boolean>(count).fill(false);

  // Scale the weights so the chances add up to the target. Anyone the scale
  // pushes over the cap is held at it, and the scale is worked out again for the
  // rest, so capping the most exposed never lowers the total. Each pass caps at
  // least one more, so this ends.
  let scale = 0;
  for (let pass = 0; pass <= count; pass++) {
    let cappedCount = 0;
    let openWeight = 0;
    weights.forEach((weight, index) => {
      if (capped[index]) cappedCount++;
      else openWeight += weight;
    });
    scale = openWeight > 0 ? Math.max(target - cappedCount * cap, 0) / openWeight : 0;

    let changed = false;
    weights.forEach((weight, index) => {
      if (!capped[index] && weight * scale > cap) {
        capped[index] = true;
        changed = true;
      }
    });
    if (!changed) break;
  }

  return {
    cause,
    toll,
    luckShare,
    scores: partial.map((entry, index) => ({
      ...entry,
      weightAfterLuck: weights[index]!,
      // Nobody is safe by rule: with any toll at all, everyone has at least the floor.
      chance: capped[index]
        ? cap
        : Math.min(Math.max(weights[index]! * scale, toll > 0 ? floor : 0), cap),
      capped: capped[index]!,
    })),
  };
}

/**
 * Rolls for each character and returns the ids of the dead. Every character has
 * their own die, from a stream keyed by their id, so adding or removing someone
 * never changes anybody else's fate on a replay.
 */
export function selectDead(scores: SurvivalScores, stream: (characterId: number) => Rng): number[] {
  return scores.scores
    .filter((score) => stream(score.id).chance(score.chance))
    .map((score) => score.id);
}

/** What a die-off did, for the published record. It names nobody. */
export interface SelectionRecord {
  cause: Cause;
  /** The share of the living the die-off was expected to take. */
  toll: number;
  living: number;
  /** The toll times the living: where the death count was expected to land. */
  expectedDeaths: number;
  deaths: number;
  /** How indiscriminate this die-off turned out to be. */
  luckShare: number;
  /** What each factor is worth, from the ruleset. */
  factors: {
    rest: number;
    explore: number;
    perMissedTurn: number;
    chanceCap: number;
    resilienceWeight: number;
    levelWeight: number;
    relevanceBonus: number;
  };
  /** How the factors weighed across everyone, as averages. No individual appears. */
  averages: {
    actionFactor: number;
    missedTurnMultiplier: number;
    regionFactor: number;
    protection: number;
    chance: number;
  };
  /** How many had their chance held at the cap. */
  cappedCount: number;
}

/** What this year's condition does to a rester's danger. 1 in a year without one. */
export function restRiskOf(state: Pick<YearState, "conditions">): number {
  return state.conditions?.restRiskMultiplier ?? 1;
}

function average(values: number[]): number {
  return values.length > 0 ? values.reduce((total, value) => total + value, 0) / values.length : 0;
}

/**
 * Applies a toll to the living: scores everyone, rolls for each, and marks the
 * dead with the cause of death. Returns the record to publish.
 */
export function applyToll(
  state: YearState,
  input: {
    toll: number;
    cause: Cause;
    /** Recorded on each of the dead, for example "great_flood". */
    causeOfDeath: string;
    ruleset: Ruleset;
    /** Streams from the calling step. See StepContext. */
    stream: (key: string | number) => Rng;
  } & SurvivalOptions,
): { state: YearState; record: SelectionRecord; scores: SurvivalScores } {
  const inputs = survivalInputs(state, input.ruleset);
  const scores = computeSurvivalScores(
    inputs,
    input.toll,
    input.cause,
    input.ruleset,
    input.stream("luck"),
    { ...input, restRiskMultiplier: input.restRiskMultiplier ?? restRiskOf(state) },
  );
  const dead = selectDead(scores, (id) => input.stream(`die.${id}`));
  const { risk, survival } = input.ruleset;

  return {
    state: killCharacters(state, dead, input.causeOfDeath),
    scores,
    record: {
      cause: input.cause,
      toll: input.toll,
      living: inputs.length,
      expectedDeaths: input.toll * inputs.length,
      deaths: dead.length,
      luckShare: scores.luckShare,
      factors: {
        rest: risk.restRiskModifier,
        explore: risk.exploreRiskModifier,
        perMissedTurn: risk.missedTurnMultiplier,
        chanceCap: risk.probabilityCap,
        resilienceWeight: survival.resilienceWeight,
        levelWeight: survival.levelWeight,
        relevanceBonus: survival.relevanceBonus,
      },
      averages: {
        actionFactor: average(scores.scores.map((score) => score.actionFactor)),
        missedTurnMultiplier: average(scores.scores.map((score) => score.missedTurnMultiplier)),
        regionFactor: average(scores.scores.map((score) => score.regionFactor)),
        protection: average(scores.scores.map((score) => score.protection.total)),
        chance: average(scores.scores.map((score) => score.chance)),
      },
      cappedCount: scores.scores.filter((score) => score.capped).length,
    },
  };
}
