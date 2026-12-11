import type { Ruleset } from "../ruleset/schema";
import type { YearStepHandler } from "./pipeline";
import { type YearRegion, type YearState, livingCharacters, withSummary } from "./state";

/**
 * The tally: the first step of a year. It adds up what everyone did into food
 * produced and eaten, knowledge from discoveries, labour for shared projects,
 * and stability.
 *
 * It decides nothing about who lives. A shortfall is recorded here; what it
 * costs in lives is for the attrition rules.
 *
 * Stone Age numbers only, for now. Each region feeds itself.
 */

export interface RegionTally {
  regionId: number;
  people: number;
  produced: number;
  /** Food eaten, and food spent on exploring. */
  needed: number;
  /** How much of what was needed could not be found, after the reserve. */
  shortfall: number;
  reserve: number;
}

/** One region's food for the year. */
export function tallyRegion(
  region: YearRegion,
  actions: readonly string[],
  ruleset: Ruleset,
): RegionTally {
  const { workFood, restFood, exploreFoodCost, foodPerPerson } = ruleset.stoneAge;
  let produced = 0;
  let exploring = 0;
  for (const action of actions) {
    if (action === "work") produced += workFood;
    else if (action === "rest") produced += restFood;
    else if (action === "explore") exploring += exploreFoodCost;
    // Build, Learn and Migrate produce no food.
  }
  const needed = actions.length * foodPerPerson + exploring;
  const balance = region.foodReserve + produced - needed;
  return {
    regionId: region.id,
    people: actions.length,
    produced,
    needed,
    shortfall: Math.max(-balance, 0),
    reserve: Math.max(balance, 0),
  };
}

/**
 * Stability after a year. It climbs back a little in a year with enough food,
 * and falls in a year without, by more the larger the share that was missing.
 */
export function nextStability(
  current: number,
  food: { needed: number; shortfall: number },
  ruleset: Ruleset,
): number {
  const { max, recoveryPerYear, shortfallPenalty } = ruleset.stability;
  const change =
    food.shortfall > 0 && food.needed > 0
      ? -shortfallPenalty * (food.shortfall / food.needed)
      : recoveryPerYear;
  return Math.min(Math.max(current + change, 0), max);
}

export const tally: YearStepHandler = {
  name: "tally",
  run(state, { ruleset, rng }): YearState {
    const living = livingCharacters(state);

    const regions = state.regions.map((region) => {
      const actions = living
        .filter((character) => character.regionId === region.id)
        .map((character) => character.action);
      return { region, result: tallyRegion(region, actions, ruleset) };
    });

    // One roll for each explorer, in id order.
    const discoveries = living.filter(
      (character) =>
        character.action === "explore" && rng.chance(ruleset.stoneAge.exploreDiscoveryChance),
    ).length;
    const knowledgeGained = discoveries * ruleset.stoneAge.knowledgePerDiscovery;

    const labour = living.filter((character) => character.action === "build").length;

    const food = regions.reduce(
      (total, { result }) => ({
        produced: total.produced + result.produced,
        needed: total.needed + result.needed,
        shortfall: total.shortfall + result.shortfall,
        reserve: total.reserve + result.reserve,
      }),
      { produced: 0, needed: 0, shortfall: 0, reserve: 0 },
    );
    const stability = nextStability(state.world.stability, food, ruleset);

    return withSummary(
      {
        ...state,
        world: {
          ...state.world,
          knowledge: state.world.knowledge + knowledgeGained,
          stability,
        },
        regions: regions.map(({ region, result }) => ({ ...region, foodReserve: result.reserve })),
      },
      "tally",
      // Totals only. Never how many chose each action.
      {
        food,
        knowledge: {
          discoveries,
          gained: knowledgeGained,
          total: state.world.knowledge + knowledgeGained,
        },
        labour,
        stability: { before: state.world.stability, after: stability },
      },
    );
  },
};
