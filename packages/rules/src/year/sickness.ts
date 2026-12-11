import type { Ruleset } from "../ruleset/schema";
import type { YearStepHandler } from "./pipeline";
import { killCharacters, livingCharacters, withSummary } from "./state";

/**
 * Neglect sickness: a character whose player has stopped playing can fall sick
 * and die on its own.
 *
 * The count of missed turns in a row is kept elsewhere: it goes up when a year
 * resolves with nothing submitted, and back to zero the moment any action is
 * submitted. This only reads it.
 */

/** The cause recorded for a death from neglect. */
export const SICKNESS_CAUSE = "sickness";

/**
 * The chance that a character with this many missed turns in a row dies of
 * sickness this year. Nothing for a character who has missed none; the base
 * chance on the first miss; multiplied for each miss after it; never above the cap.
 */
export function sicknessChance(missedTurns: number, ruleset: Ruleset): number {
  if (missedTurns < 1) return 0;
  const { sicknessBaseChance, missedTurnMultiplier, probabilityCap } = ruleset.risk;
  return Math.min(sicknessBaseChance * missedTurnMultiplier ** (missedTurns - 1), probabilityCap);
}

/** The yearly sickness roll, for every living character who has missed a turn. */
export const neglectSickness: YearStepHandler = {
  name: "neglectSickness",
  run(state, { ruleset, rng }) {
    const atRisk = livingCharacters(state).filter((character) => character.missedTurns >= 1);
    // One roll each, in id order.
    const dead = atRisk.filter((character) =>
      rng.chance(sicknessChance(character.missedTurns, ruleset)),
    );
    return withSummary(
      killCharacters(
        state,
        dead.map((character) => character.id),
        SICKNESS_CAUSE,
      ),
      "sickness",
      { atRisk: atRisk.length, deaths: dead.length },
    );
  },
};
