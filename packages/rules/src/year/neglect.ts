import type { Rng } from "../rng";
import type { Ruleset } from "../ruleset/schema";
import type { YearStepHandler } from "./pipeline";
import { type YearCharacter, killCharacters, livingCharacters, withSummary } from "./state";

/**
 * Neglect: what missing turns costs a character.
 *
 * The count of missed turns in a row is kept on the character. It goes up by one
 * when a year resolves with nothing submitted, and back to zero the moment any
 * action is submitted. Missing turns never kills by rule: it multiplies the
 * chance of being taken in a die-off, and it brings a chance of fatal sickness.
 */

/** The cause recorded for a death from neglect. */
export const SICKNESS_CAUSE = "sickness";

/**
 * What a character's risk in a die-off is multiplied by after this many missed
 * turns in a row: 1, 2, 4, 8... It is not capped here. The cap applies to the
 * final chance, so seven misses really is 128 times the risk.
 */
export function missedTurnMultiplier(missedTurns: number, ruleset: Ruleset): number {
  return ruleset.risk.missedTurnMultiplier ** Math.max(missedTurns, 0);
}

/**
 * The chance that a character with this many missed turns in a row dies of
 * sickness this year. Nothing for a character who has missed none; the base
 * chance on the first miss; multiplied for each miss after it; never above the cap.
 */
export function sicknessChance(missedTurns: number, ruleset: Ruleset): number {
  if (missedTurns < 1) return 0;
  const { sicknessBaseChance, probabilityCap } = ruleset.risk;
  return Math.min(
    sicknessBaseChance * missedTurnMultiplier(missedTurns - 1, ruleset),
    probabilityCap,
  );
}

/**
 * The yearly sickness roll. Returns the ids of those it takes. Each character at
 * risk has their own die, from their own stream, so a replay takes the same
 * people whoever else is in the world.
 */
export function rollNeglectSickness(
  characters: readonly YearCharacter[],
  ruleset: Ruleset,
  stream: (characterId: number) => Rng,
): number[] {
  return characters
    .filter((character) => character.alive && character.missedTurns >= 1)
    .filter((character) =>
      stream(character.id).chance(sicknessChance(character.missedTurns, ruleset)),
    )
    .map((character) => character.id);
}

/** The step: runs before any other die-off, so the sick are not also in its pool. */
export const neglectSickness: YearStepHandler = {
  name: "neglect",
  run(state, { ruleset, stream }) {
    const atRisk = livingCharacters(state).filter((character) => character.missedTurns >= 1);
    const dead = rollNeglectSickness(state.characters, ruleset, stream);
    return withSummary(killCharacters(state, dead, SICKNESS_CAUSE), "sickness", {
      atRisk: atRisk.length,
      deaths: dead.length,
    });
  },
};
