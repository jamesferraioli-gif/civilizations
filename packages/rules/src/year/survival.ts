import type { Rng } from "../rng";
import type { Ruleset } from "../ruleset/schema";
import { type YearCharacter, type YearState, killCharacters, livingCharacters } from "./state";

/**
 * Survival: turning a toll into who dies.
 *
 * A toll is the share of the living a disaster is expected to take. It becomes
 * one personal chance per character, weighted by what they did and how many
 * turns they have missed, and each character then gets their own roll. So the
 * number of deaths lands near the toll without matching it, nobody is certain to
 * die, and nobody is certain to survive.
 */

/**
 * How exposed a character is, compared with one who worked and has missed no
 * turns (who weighs 1). Resting lowers it, exploring raises it a little, and
 * every missed turn in a row multiplies it.
 */
export function survivalWeight(character: YearCharacter, ruleset: Ruleset): number {
  const { restRiskModifier, exploreRiskModifier, missedTurnMultiplier } = ruleset.risk;
  let weight = missedTurnMultiplier ** character.missedTurns;
  if (character.action === "rest") weight *= restRiskModifier;
  if (character.action === "explore") weight *= exploreRiskModifier;
  return weight;
}

export interface DeathChanceOptions {
  /**
   * How far personal weights are ignored: 0 uses them fully, 1 gives everyone
   * the same chance. Cataclysms set this above 0, because they are meant to
   * feel indiscriminate.
   */
  indiscriminateShare?: number;
}

/**
 * One death chance per living character, by id.
 *
 * The chances add up to the toll times the number of living, so the expected
 * number of deaths is the toll. A character twice as exposed as another is twice
 * as likely to die, until the ruleset's cap: no chance ever goes above it, and
 * what the cap takes from the most exposed is shared among the rest.
 */
export function deathChances(
  living: readonly YearCharacter[],
  toll: number,
  ruleset: Ruleset,
  options: DeathChanceOptions = {},
): Map<number, number> {
  const chances = new Map<number, number>();
  if (living.length === 0) return chances;

  const cap = ruleset.risk.probabilityCap;
  const share = Math.min(Math.max(options.indiscriminateShare ?? 0, 0), 1);
  const raw = living.map((character) => survivalWeight(character, ruleset));
  const mean = raw.reduce((total, weight) => total + weight, 0) / living.length;
  // Blend each weight toward the average by the indiscriminate share.
  const weights = raw.map((weight) => mean * share + weight * (1 - share));

  const target = Math.min(Math.max(toll, 0), 1) * living.length;
  const capped = new Array<boolean>(living.length).fill(false);

  // Scale the weights so the chances add up to the target. Anyone the scale
  // pushes over the cap is held at it, and the scale is worked out again for the
  // rest. Each pass caps at least one more, so this ends.
  let scale = 0;
  for (let pass = 0; pass <= living.length; pass++) {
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

  living.forEach((character, index) => {
    chances.set(character.id, capped[index] ? cap : Math.min(weights[index]! * scale, cap));
  });
  return chances;
}

/** What a selection did, for the published record. It names nobody. */
export interface SelectionRecord {
  /** The share of the living the disaster was expected to take. */
  toll: number;
  living: number;
  /** The toll times the living: where the death count was expected to land. */
  expectedDeaths: number;
  deaths: number;
  /** The factors that weighed on each person's chance. */
  factors: {
    rest: number;
    explore: number;
    perMissedTurn: number;
    chanceCap: number;
    indiscriminateShare: number;
  };
}

/**
 * Applies a toll to the living: works out each character's chance, rolls for
 * each in id order, and marks the dead with the cause.
 */
export function applyToll(
  state: YearState,
  input: { toll: number; cause: string; rng: Rng; ruleset: Ruleset } & DeathChanceOptions,
): { state: YearState; record: SelectionRecord } {
  const living = livingCharacters(state);
  const chances = deathChances(living, input.toll, input.ruleset, input);
  // One roll each, always, in a fixed order, so the stream is the same on a replay.
  const dead = living.filter((character) => input.rng.chance(chances.get(character.id) ?? 0));

  return {
    state: killCharacters(
      state,
      dead.map((character) => character.id),
      input.cause,
    ),
    record: {
      toll: input.toll,
      living: living.length,
      expectedDeaths: input.toll * living.length,
      deaths: dead.length,
      factors: {
        rest: input.ruleset.risk.restRiskModifier,
        explore: input.ruleset.risk.exploreRiskModifier,
        perMissedTurn: input.ruleset.risk.missedTurnMultiplier,
        chanceCap: input.ruleset.risk.probabilityCap,
        indiscriminateShare: input.indiscriminateShare ?? 0,
      },
    },
  };
}
