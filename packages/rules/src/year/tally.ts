import type { Rng } from "../rng";
import type { Ruleset } from "../ruleset/schema";
import {
  holdingOf,
  indexSkills,
  outputMultiplier as skillOutput,
  startingSkill,
} from "../skills/effects";
import { inTransition } from "../eras/transition";
import { politicalEffects } from "../politics/structures";
import { crowdingCapacity } from "./attrition";
import { combinedModifiers } from "./modifiers";
import { projectModifiers } from "../projects/engine";
import { type NewRegion, foodIsShared, openRegion, terrainYield } from "../regions/engine";
import { resolveExplore } from "./explore";
import type { YearStepHandler } from "./pipeline";
import {
  YEAR_ACTION_TYPES,
  type YearActionType,
  type YearDiscovery,
  type YearState,
  livingCharacters,
  withSummary,
} from "./state";

/**
 * The tally: the first step of a year. It adds up what everyone did into food
 * produced and eaten, knowledge from discoveries, labour for shared projects,
 * and stability, and it raises the risk indicators the dashboard shows.
 *
 * It decides nothing about who lives. A shortfall or a low reserve is recorded
 * here; what it costs in lives is for the attrition rules, which read this.
 *
 * A character who submitted nothing is counted as doing their default action,
 * Work. That is settled when the year is loaded, before this runs.
 */

/**
 * Food one character produces in a year, by what they did. Keyed by action so
 * later eras and skills can extend it; every era uses the Stone Age numbers for now.
 */
export function foodProduced(action: YearActionType, era: number, ruleset: Ruleset): number {
  const table: Record<number, Partial<Record<YearActionType, number>>> = {
    1: { work: ruleset.stoneAge.workFood, rest: ruleset.stoneAge.restFood },
  };
  // Build, Learn, Migrate and Explore produce no food.
  return (table[era] ?? table[1]!)[action] ?? 0;
}

/**
 * Extra food one character uses in a year, by what they did, on top of what
 * everyone eats. Exploring, learning and building are harder labour than the
 * rest, and each uses more.
 */
export function effortFoodCost(action: YearActionType, ruleset: Ruleset): number {
  const { exploreFoodCost, learnFoodCost, buildFoodCost } = ruleset.stoneAge;
  const table: Partial<Record<YearActionType, number>> = {
    explore: exploreFoodCost,
    learn: learnFoodCost,
    build: buildFoodCost,
  };
  return table[action] ?? 0;
}

// eslint-disable-next-line civ/no-numeric-literals -- The precision food is kept to, not a game number.
const FOOD_PARTS = 1000;

/**
 * Food is kept to a thousandth of a unit. Rounding every amount to that grid
 * stops tiny floating-point errors building up over hundreds of years.
 */
export function roundFood(amount: number): number {
  return Math.round(amount * FOOD_PARTS) / FOOD_PARTS;
}

export interface RegionTally {
  regionId: number;
  people: number;
  produced: number;
  /** Food spent on exploring. */
  /** Extra food used by those who explored, learned or built, on top of what they ate. */
  effortCost: number;
  /** Food eaten: the people times what one person eats. */
  consumed: number;
  /** How much of what was needed could not be found, even from the reserve. */
  shortfall: number;
  /** Food thrown away because the region cannot keep that much. */
  spoiled: number;
  reserve: number;
}

export interface TallyResult {
  regions: RegionTally[];
  food: {
    produced: number;
    /** Extra food used by those who explored, learned or built, on top of what they ate. */
    effortCost: number;
    consumed: number;
    shortfall: number;
    spoiled: number;
    reserve: number;
    /** What output was multiplied by this year. Below 1 after a cataclysm. */
    outputMultiplier: number;
    /** What Work's food was multiplied by this year, by the year's condition. 1 when none. */
    workMultiplier: number;
  };
  knowledge: { discoveries: number; gained: number; total: number };
  /** One unit for each Build. With no project to take it, all of it is unspent. */
  labour: { total: number; unspent: number };
  stability: { before: number; after: number; changes: StabilityChanges };
  indicators: {
    /** True when the food in store would not feed the living for one year. */
    foodReserveLow: boolean;
  };
  /**
   * How many took each action. For working out the totals above only: actions
   * are blind, so this must never be published.
   */
  actionCounts: Record<YearActionType, number>;
  /** Who discovered what. Kept out of the tally's own totals; published separately. */
  discoveries: YearDiscovery[];
  /** Regions found this year, to be opened when the year is saved. */
  newRegions: NewRegion[];
  /** True when the regions shared one food store this year. */
  shared: boolean;
}

/** What pulls stability down in a year. Each is 0 when it does not apply. */
export interface StabilityPressures {
  /** Share of living players who submitted nothing this year. */
  missedShare?: number;
  /** How far the most crowded region is over what its land holds: 1 is twice. */
  crowding?: number;
  /** How far food in store is over the surplus line: 1 is twice the line. */
  surplus?: number;
}

/**
 * Stability after a year. It climbs back a little in any year without hunger.
 * Hunger, many missed turns, crowding and a hoarded surplus each pull it down,
 * by more the worse they are, added together against that recovery.
 */
/**
 * What moved stability this year, in points: each pressure as a loss (0 or
 * negative), or the recovery of a calm year. Totals only, so safe to publish.
 */
export interface StabilityChanges {
  hunger: number;
  missedTurns: number;
  crowding: number;
  surplus: number;
  recovery: number;
}

export function stabilityChanges(
  food: { needed: number; shortfall: number },
  ruleset: Ruleset,
  pressures: StabilityPressures = {},
  /** What the political structure multiplies losses and recovery by. */
  factors: { loss: number; recovery: number } = { loss: 1, recovery: 1 },
): StabilityChanges {
  const {
    recoveryPerYear,
    shortfallPenalty,
    missedTurnPenalty,
    missedTurnTolerance,
    crowdingPenalty,
    surplusPenalty,
  } = ruleset.stability;
  const hunger = food.shortfall > 0 && food.needed > 0 ? food.shortfall / food.needed : 0;
  const missed =
    Math.max((pressures.missedShare ?? 0) - missedTurnTolerance, 0) / (1 - missedTurnTolerance);
  // A loss as negative points; never -0, so the published numbers read cleanly.
  const lose = (points: number) => (points > 0 ? -points * factors.loss : 0);
  const losses = {
    hunger: lose(shortfallPenalty * hunger),
    missedTurns: lose(missedTurnPenalty * missed),
    crowding: lose(crowdingPenalty * Math.max(pressures.crowding ?? 0, 0)),
    surplus: lose(surplusPenalty * Math.max(pressures.surplus ?? 0, 0)),
  };
  // A fed civilization mends a little every year, whatever else presses on it:
  // a small pressure is absorbed, a large one still pulls stability down.
  const fed = losses.hunger === 0;
  return { ...losses, recovery: fed ? recoveryPerYear * factors.recovery : 0 };
}

export function nextStability(
  current: number,
  food: { needed: number; shortfall: number },
  ruleset: Ruleset,
  pressures: StabilityPressures = {},
  factors?: { loss: number; recovery: number },
): number {
  const changes = stabilityChanges(food, ruleset, pressures, factors);
  const change = Object.values(changes).reduce((total, points) => total + points, 0);
  return Math.min(Math.max(current + change, 0), ruleset.stability.max);
}

/**
 * Totals one year. Pure: the same state, ruleset and seed always give the same
 * result. Each explorer rolls for a discovery on their own stream. A skill
 * multiplies what its holder's Work, Build and Explore are worth.
 */
export function tallyYear(
  state: YearState,
  ruleset: Ruleset,
  stream: (key: string) => Rng,
): TallyResult {
  const { foodPerPerson } = ruleset.stoneAge;
  const skills = indexSkills(state.skills);
  const starting = startingSkill(skills);
  // What the political structure changes. Nothing, in a world without one.
  const politics = politicalEffects(state, ruleset);
  const factor = (character: YearState["characters"][number], kind: "food" | "labour"): number =>
    skillOutput(
      // With no skill, the starting skill: worth less once its era has passed.
      holdingOf(skills, starting, character),
      kind,
      state.world.era,
      ruleset,
      politics.levelOutput,
    );
  const living = livingCharacters(state);
  const { era, year, outputMultiplier, outputPenaltyUntilYear } = state.world;
  const penalty =
    outputPenaltyUntilYear !== null && year <= outputPenaltyUntilYear ? outputMultiplier : 1;
  // This year's condition (a harsh winter, a herd on the move) and whatever
  // lasting effects are running (a bumper harvest, a long winter after a disaster).
  const condition = state.conditions ?? {};
  const lasting = combinedModifiers(state);
  // What the standing shared projects change: a Granary, Walls, a University.
  const built = projectModifiers(state, ruleset);
  // While a transition lasts, the new era's tools raise output.
  const multiplier =
    penalty *
    (inTransition(state.world) ? ruleset.eras.transition.outputMultiplier : 1) *
    (condition.foodMultiplier ?? 1) *
    lasting.foodOutput;
  const workMultiplier = condition.workMultiplier ?? 1;

  const actionCounts = Object.fromEntries(YEAR_ACTION_TYPES.map((action) => [action, 0])) as Record<
    YearActionType,
    number
  >;
  for (const character of living) actionCounts[character.action]++;

  /** What a store holding `balance` keeps, for people who eat `consumed` a year. */
  const settle = (balance: number, consumed: number) => {
    const cap = roundFood(
      consumed * ruleset.stoneAge.reserveCapYears * politics.reserveCap * built.foodCapMult,
    );
    // Food kept beyond a few years' eating rots: a share of the excess is lost each
    // year, so a store settles at a level instead of filling without end.
    const fresh = consumed * ruleset.stoneAge.spoilFromYears;
    const rotted = roundFood(Math.max(balance - fresh, 0) * ruleset.stoneAge.spoilShare);
    const kept = Math.min(Math.max(balance - rotted, 0), cap);
    return {
      shortfall: Math.max(-balance, 0),
      spoiled: roundFood(Math.max(balance, 0) - kept),
      reserve: kept,
    };
  };
  const gatheredIn = state.regions.map((region) => {
    const here = living.filter((character) => character.regionId === region.id);
    let gathered = 0;
    let effort = 0;
    for (const character of here) {
      gathered +=
        foodProduced(character.action, era, ruleset) *
        (character.action === "work"
          ? factor(character, "food") *
            workMultiplier *
            // The land itself: a river valley grows more, the steppe favours herders.
            terrainYield(region.terrain, character.skillId, ruleset)
          : 1);
      effort += effortFoodCost(character.action, ruleset);
    }
    const produced = roundFood(gathered * multiplier * politics.foodFactor);
    const effortCost = roundFood(effort);
    const consumed = roundFood(here.length * foodPerPerson);
    return {
      regionId: region.id,
      people: here.length,
      produced,
      effortCost,
      consumed,
      balance: roundFood(region.foodReserve + produced - effortCost - consumed),
    };
  });
  // Before trade, each region feeds itself: a hungry region gets nothing from a
  // full one. Once enough hold Trade, food moves and there is one store.
  const shared = gatheredIn.length > 1 && foodIsShared(state, ruleset);
  const total = (pick: (region: (typeof gatheredIn)[number]) => number) =>
    gatheredIn.reduce((sum, region) => sum + pick(region), 0);
  const pooled = shared
    ? settle(
        roundFood(total((region) => region.balance)),
        roundFood(total((region) => region.consumed)),
      )
    : null;
  const allPeople = total((region) => region.people);
  const regions = gatheredIn.map(({ balance, ...region }): RegionTally => {
    if (!pooled) return { ...region, ...settle(balance, region.consumed) };
    // One store, kept where the people are: nothing is counted twice.
    const share = allPeople > 0 ? region.people / allPeople : 0;
    return {
      ...region,
      shortfall: roundFood(pooled.shortfall * share),
      spoiled: roundFood(pooled.spoiled * share),
      reserve: roundFood(pooled.reserve * share),
    };
  });

  const explored = resolveExplore(
    living.filter((character) => character.action === "explore"),
    {
      era,
      skills,
      discoveryMultiplier: (state.conditions?.discoveryMultiplier ?? 1) * politics.discovery,
      // The map has room for more until the last place around the homeland is taken.
      landToFind: state.regions.filter((region) => region.discovered).length < ruleset.regions.max,
    },
    ruleset,
    stream,
  );
  // Only so many regions open in a year, and only while the map has room. Land
  // found beyond that is a discovery all the same: it adds knowledge instead.
  const room = Math.max(
    Math.min(
      ruleset.regions.max - state.regions.filter((region) => region.discovered).length,
      ruleset.regions.maxOpenedPerYear,
    ),
    0,
  );
  const newRegions: NewRegion[] = [];
  let unopened = 0;
  const found = explored.discoveries.map((discovery) => {
    if (discovery.kind !== "region") return discovery;
    const opened =
      newRegions.length < room
        ? openRegion(state.regions, newRegions.length, stream("discovery.terrain"), ruleset)
        : null;
    if (opened) {
      newRegions.push(opened);
      return discovery;
    }
    unopened += 1;
    return { ...discovery, kind: "knowledge" as const };
  });
  const discoveries = found.length;
  // A golden age makes every discovery worth more.
  const gained =
    (explored.knowledgeGained + unopened * ruleset.stoneAge.knowledgePerDiscovery) *
    lasting.knowledge *
    built.knowledgeGrowthMult;
  const labour = roundFood(
    living
      .filter((character) => character.action === "build")
      .reduce((total, character) => total + factor(character, "labour"), 0),
  );

  const need = living.length * foodPerPerson;
  const capacities = new Map(
    state.regions.map((region) => [region.id, crowdingCapacity(state, region, ruleset)]),
  );
  const { densityLimit, foodSurplusYears } = ruleset.attrition;
  let crowding = 0;
  for (const region of regions) {
    const capacity = capacities.get(region.regionId) ?? 0;
    if (capacity > 0) crowding = Math.max(crowding, region.people / capacity / densityLimit - 1);
  }
  const missed = living.filter((character) => !character.submitted).length;

  const sum = (pick: (region: RegionTally) => number) =>
    roundFood(regions.reduce((total, region) => total + pick(region), 0));
  const food = {
    produced: sum((region) => region.produced),
    effortCost: sum((region) => region.effortCost),
    consumed: sum((region) => region.consumed),
    shortfall: sum((region) => region.shortfall),
    spoiled: sum((region) => region.spoiled),
    reserve: sum((region) => region.reserve),
    outputMultiplier: multiplier,
    workMultiplier,
  };

  const stabilityFood = { needed: food.consumed + food.effortCost, shortfall: food.shortfall };
  const pressures: StabilityPressures = {
    missedShare: living.length > 0 ? missed / living.length : 0,
    crowding,
    surplus: need > 0 ? (food.reserve / need - foodSurplusYears) / foodSurplusYears : 0,
  };

  const stabilityFactors = { loss: politics.stabilityLoss, recovery: politics.recoveryFactor };

  return {
    regions,
    food,
    knowledge: { discoveries, gained, total: state.world.knowledge + gained },
    // Shared projects do not exist yet, so nothing can take the labour.
    labour: { total: labour, unspent: labour },
    stability: {
      before: state.world.stability,
      // Walls add their own steadiness on top of whatever the year did.
      after: Math.min(
        nextStability(state.world.stability, stabilityFood, ruleset, pressures, stabilityFactors) +
          built.stabilityBonus,
        ruleset.stability.max,
      ),
      changes: stabilityChanges(stabilityFood, ruleset, pressures, stabilityFactors),
    },
    indicators: { foodReserveLow: food.reserve < living.length * foodPerPerson },
    actionCounts,
    discoveries: found,
    newRegions,
    shared,
  };
}

export const tally: YearStepHandler = {
  name: "tally",
  run(state, { ruleset, stream }): YearState {
    const result = tallyYear(state, ruleset, stream);
    const reserves = new Map(result.regions.map((region) => [region.regionId, region.reserve]));
    // Published: totals only. The per-action counts stay behind.
    const {
      actionCounts: _private,
      regions: tallied,
      discoveries,
      newRegions,
      ...published
    } = result;
    // How much of its food each region went without: hunger falls where the food ran out.
    const regionHunger = new Map(
      tallied.map((region) => {
        const needed = region.consumed + region.effortCost;
        return [region.regionId, needed > 0 ? Math.min(region.shortfall / needed, 1) : 0] as const;
      }),
    );
    const noted =
      newRegions.length > 0
        ? withSummary(state, "regionDiscovered", {
            regions: newRegions.map(({ name, terrain }) => ({ name, terrain })),
          })
        : state;
    return withSummary(
      {
        ...noted,
        discoveries,
        newRegions,
        regionHunger,
        world: {
          ...state.world,
          knowledge: result.knowledge.total,
          stability: result.stability.after,
        },
        regions: state.regions.map((region) => ({
          ...region,
          foodReserve: reserves.get(region.id) ?? region.foodReserve,
        })),
      },
      "tally",
      published,
    );
  },
};
