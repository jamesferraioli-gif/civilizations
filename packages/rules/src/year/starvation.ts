import type { Ruleset } from "../ruleset/schema";
import { politicalEffects } from "../politics/structures";
import { yearShortfall } from "./births";
import type { YearStepHandler } from "./pipeline";
import { type YearState, killCharacters, livingCharacters, withSummary } from "./state";
import { computeSurvivalScores, survivalInputs } from "./survival";

/**
 * Starvation: hunger kills directly. When the year's food runs short even after
 * the reserve, a share of the living die, in proportion to the share of food
 * that was missing. Unlike a die-off it is not a gamble: a shortfall always
 * costs lives, so the dashboard's food line means what it says.
 *
 * Who starves follows the survival scoring, so the exposed (missed turns,
 * explorers) go first, but by weighted lot, never as a fixed list.
 */

export const STARVATION_CAUSE = "starvation";

/** Share of the living who starve, from the share of the food needed that was missing. */
export function starvationToll(missingShare: number, ruleset: Ruleset): number {
  if (missingShare <= 0) return 0;
  const { starvationShare, starvationCap } = ruleset.attrition;
  return Math.min(missingShare * starvationShare, starvationCap);
}

/**
 * How much of the hunger each region carries, by how much of its own food it
 * went without. Undefined when the tally recorded no difference between
 * regions: everyone shares it.
 */
export function hungerFactors(state: YearState): Map<number, number> | undefined {
  const hunger = state.regionHunger;
  if (!hunger || hunger.size <= 1) return undefined;
  const worst = Math.max(...hunger.values());
  if (worst <= 0) return undefined;
  return new Map([...hunger.entries()].map(([regionId, share]) => [regionId, share / worst]));
}

export const starvation: YearStepHandler = {
  name: "starvation",
  run(state, { ruleset, stream }) {
    const living = livingCharacters(state);
    const shortfall = yearShortfall(state);
    const need = living.length * ruleset.stoneAge.foodPerPerson;
    const politics = politicalEffects(state, ruleset);
    const toll =
      need > 0
        ? Math.min(
            starvationToll(Math.min(shortfall / need, 1), ruleset) * politics.starvationToll,
            1,
          )
        : 0;
    if (toll <= 0) return withSummary(state, "starvation", { toll: 0, deaths: 0 });

    // The count: the toll of the living, with the fraction settled by one roll,
    // so a small world can still lose someone and the average is exact.
    const exact = toll * living.length;
    const whole = Math.floor(exact);
    const count = Math.min(
      whole + (stream("starvation-count").chance(exact - whole) ? 1 : 0),
      living.length,
    );

    // Weighted lot without replacement: each draws -ln(u) / weight, lowest first.
    const scores = computeSurvivalScores(
      survivalInputs(state, ruleset),
      toll,
      "attrition",
      ruleset,
      stream("starvation-luck-share"),
      {
        causeTags: ["famine"],
        evenness: politics.evenHunger,
        // Hunger falls where the food ran out: a region that ate has nobody starve.
        ...(hungerFactors(state) ? { regionFactors: hungerFactors(state)! } : {}),
      },
    ).scores;
    const keyed = scores.map((score) => {
      const draw = stream(`starvation-select.${score.id}`).next();
      const weight = Math.max(score.weightAfterLuck, Number.MIN_VALUE);
      return { id: score.id, key: -Math.log(1 - draw) / weight };
    });
    keyed.sort((a, b) => a.key - b.key || a.id - b.id);
    const dead = keyed.slice(0, count).map((entry) => entry.id);

    return withSummary(killCharacters(state, dead, STARVATION_CAUSE), "starvation", {
      toll,
      deaths: dead.length,
    });
  },
};
