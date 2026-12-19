import { describe, expect, it } from "vitest";
import {
  effortFoodCost,
  RULESET_DEFAULTS,
  type Ruleset,
  type TallyResult,
  type YearState,
  nextStability,
  rngFor,
  roundFood,
  stepContext,
  tally,
  tallyYear,
} from "./index";
import { crowd, doing, world } from "./test-support";

const ruleset: Ruleset = RULESET_DEFAULTS;

const run = (state: YearState, rules: Ruleset = ruleset): TallyResult =>
  tallyYear(state, rules, (id) => rngFor(state.world.seed, state.world.year, `explore.${id}`));

/** A world with stability 60 and knowledge 4, so changes to both can be seen. */
const at = (characters: ReturnType<typeof crowd>, reserves: number[] = [0]) =>
  world(characters, { year: 8, knowledge: 4, stability: 60 }, reserves);

describe("the year's tally", () => {
  it("starts from the Stone Age numbers in the ruleset", () => {
    expect(ruleset.stoneAge).toMatchObject({
      workFood: 2,
      restFood: 0.25,
      exploreFoodCost: 0.5,
      learnFoodCost: 0.5,
      buildFoodCost: 0.5,
      exploreDiscoveryChance: 0.035,
      foodPerPerson: 1,
      knowledgePerDiscovery: 1,
      reserveCapYears: 5,
    });
    expect(ruleset.stoneAge.restFood).toBeLessThan(ruleset.stoneAge.workFood);
  });

  describe("worked examples", () => {
    it("everyone works: 10 people gather 20, eat 10, and 10 goes into store", () => {
      const result = run(at(doing(10, "work"), [3]));
      expect(result.food).toEqual({
        produced: 20,
        effortCost: 0,
        consumed: 10,
        shortfall: 0,
        spoiled: 0,
        reserve: 13,
        outputMultiplier: 1,
        workMultiplier: 1,
      });
      expect(result.actionCounts).toEqual({
        work: 10,
        explore: 0,
        build: 0,
        rest: 0,
        learn: 0,
        migrate: 0,
      });
    });

    it("mostly rest: 2 work and 8 rest gather 6 and fall 4 short", () => {
      const result = run(at([...doing(2, "work"), ...doing(8, "rest", 10)]));
      // 2 x 2 + 8 x 0.25 = 6 gathered. 10 eaten.
      expect(result.food).toMatchObject({ produced: 6, consumed: 10, shortfall: 4, reserve: 0 });
    });

    it("heavy explore: 6 explorers cost 3 food and gather none", () => {
      const result = run(at([...doing(4, "work"), ...doing(6, "explore", 10)], [10]));
      // 8 gathered, 3 spent exploring, 10 eaten: 10 + 8 - 3 - 10 = 5.
      expect(result.food).toMatchObject({ produced: 8, effortCost: 3, consumed: 10, reserve: 5 });
    });

    it("Learn and Migrate add nothing, and learning uses extra food", () => {
      const result = run(at([...doing(5, "learn"), ...doing(5, "migrate", 10)], [30]));
      // 10 eaten, and the 5 learners use 2.5 more: 30 - 10 - 2.5 = 17.5.
      expect(result.food).toMatchObject({
        produced: 0,
        effortCost: 2.5,
        consumed: 10,
        reserve: 17.5,
      });
    });

    it("exploring, learning and building each use extra food; working, resting and moving do not", () => {
      for (const action of ["explore", "learn", "build"] as const) {
        expect(effortFoodCost(action, ruleset), action).toBe(0.5);
        const result = run(at(doing(10, action), [30]));
        // 10 eaten and 5 used in the effort.
        expect(result.food, action).toMatchObject({ effortCost: 5, consumed: 10, reserve: 15 });
      }
      for (const action of ["work", "rest", "migrate"] as const) {
        expect(effortFoodCost(action, ruleset), action).toBe(0);
        expect(run(at(doing(10, action), [40])).food.effortCost, action).toBe(0);
      }
    });

    it("counts the effort toward a shortfall: builders with nothing in store go hungry sooner", () => {
      // 5 work and gather 10; 10 eat 10. Level with everyone else resting, short with them building.
      const idle = run(at([...doing(5, "work"), ...doing(5, "migrate", 10)]));
      const building = run(at([...doing(5, "work"), ...doing(5, "build", 10)]));
      expect(idle.food.shortfall).toBe(0);
      expect(building.food.shortfall).toBe(2.5);
    });

    it("an empty world tallies to nothing", () => {
      const result = run(at([], [7]));
      expect(result.food).toMatchObject({ produced: 0, consumed: 0, shortfall: 0 });
      expect(result.labour).toEqual({ total: 0, unspent: 0 });
      expect(result.knowledge).toEqual({ discoveries: 0, gained: 0, total: 4 });
      expect(result.indicators.foodReserveLow).toBe(false);
    });
  });

  it("counts a character who submitted nothing as Work", () => {
    // A missed turn arrives here as the default action with submitted false.
    const missed = crowd(4, () => ({ action: "work", submitted: false, missedTurns: 2 }));
    const result = run(at(missed));
    expect(result.food.produced).toBe(8);
    expect(result.actionCounts.work).toBe(4);
  });

  it("adds one labour unit per Build and no food, unspent while there is no project", () => {
    const result = run(at([...doing(7, "build"), ...doing(20, "work", 10)]));
    expect(result.labour).toEqual({ total: 7, unspent: 7 });
    expect(result.food.produced).toBe(40);
  });

  it("never lets the reserve go below zero", () => {
    // Ten builders eat 10 and use 5 more in the effort.
    const covered = run(at(doing(10, "build"), [25]));
    expect(covered.food).toMatchObject({ reserve: 10, shortfall: 0 });
    const short = run(at(doing(10, "build"), [4]));
    expect(short.food).toMatchObject({ reserve: 0, shortfall: 11 });
  });

  it("never lets the reserve pass the cap: five years of what the region eats", () => {
    // Without rot: 10 people eat 10 a year, so at most 50 can be kept.
    const noRot = { ...ruleset, stoneAge: { ...ruleset.stoneAge, spoilShare: 0 } };
    const result = run(at(doing(10, "work"), [45]), noRot);
    expect(result.food).toMatchObject({ produced: 20, consumed: 10, reserve: 50, spoiled: 5 });
    const tighter = { ...noRot, stoneAge: { ...noRot.stoneAge, reserveCapYears: 2 } };
    expect(run(at(doing(10, "work"), [45]), tighter).food).toMatchObject({
      reserve: 20,
      spoiled: 35,
    });
  });

  it("rots a share of whatever is kept beyond two years' eating, so a store settles", () => {
    // 10 people eat 10. 45 in store and 20 gathered leaves 55: 35 beyond two years, 30% of it rots.
    const result = run(at(doing(10, "work"), [45]));
    expect(result.food).toMatchObject({ produced: 20, consumed: 10, reserve: 44.5, spoiled: 10.5 });
    // Up to two years' eating, nothing rots.
    expect(run(at(doing(10, "migrate"), [30])).food).toMatchObject({ reserve: 20, spoiled: 0 });
    // Everyone working, year after year, settles under the surplus line and never at the cap.
    let reserve = 0;
    for (let year = 0; year < 60; year++)
      reserve = run(at(doing(10, "work"), [reserve])).food.reserve;
    expect(reserve / 10).toBeGreaterThan(3);
    expect(reserve / 10).toBeLessThan(ruleset.attrition.foodSurplusYears + 0.5);
    expect(reserve / 10).toBeLessThan(ruleset.stoneAge.reserveCapYears);
  });

  it("flags a low reserve when it would not feed the living for a year", () => {
    const cases: [number, boolean][] = [
      [0, true], // 10 gathered and eaten by 10 Rest and Work... see below
      [9.75, true],
      [10, false], // exactly one year: not low
      [20, false],
    ];
    for (const [target, low] of cases) {
      // 10 people who all Migrate: nothing gathered, 10 eaten. Start with target + 10.
      const result = run(at(doing(10, "migrate"), [target + 10]));
      expect(result.food.reserve).toBe(target);
      expect(result.indicators.foodReserveLow, `reserve ${target}`).toBe(low);
    }
  });

  it("feeds each region from its own food only", () => {
    const state = at([...doing(10, "work", 1, 1), ...doing(10, "migrate", 20, 2)], [0, 2]);
    const result = run(state);
    expect(result.regions.map((entry) => entry.reserve)).toEqual([10, 0]);
    expect(result.regions.map((entry) => entry.shortfall)).toEqual([0, 8]);
    expect(result.food).toMatchObject({ produced: 20, consumed: 20, shortfall: 8, reserve: 10 });
  });

  it("does not count the dead", () => {
    const dead = doing(5, "work", 50).map((entry) => ({ ...entry, alive: false }));
    expect(run(at([...doing(4, "work"), ...dead])).food).toMatchObject({
      produced: 8,
      consumed: 4,
    });
  });

  describe("explore", () => {
    it("rolls one discovery per explorer, the same every time for the same seed", () => {
      const state = at(doing(300, "explore"), [1000]);
      const first = run(state);
      expect(run(state)).toEqual(first);
      // Every discovery adds knowledge, but for the one that opened new land.
      expect(first.newRegions).toHaveLength(1);
      expect(first.knowledge.gained).toBe(first.knowledge.discoveries - 1);
      expect(first.knowledge.total).toBe(4 + first.knowledge.discoveries - 1);

      const other = run({ ...state, world: { ...state.world, seed: 778 } });
      const third = run({ ...state, world: { ...state.world, seed: 779 } });
      expect(
        new Set([first, other, third].map((r) => r.knowledge.discoveries)).size,
      ).toBeGreaterThan(1);
    });

    it("finds discoveries at about the ruleset's chance", () => {
      let discoveries = 0;
      const trials = 400;
      for (let seed = 1; seed <= trials; seed++) {
        const state = at(doing(100, "explore"), [1000]);
        discoveries += run({ ...state, world: { ...state.world, seed } }).knowledge.discoveries;
      }
      // The ruleset's chance, for each of 100 explorers.
      const each = 100 * ruleset.stoneAge.exploreDiscoveryChance;
      expect(discoveries / trials).toBeGreaterThan(each * 0.88);
      expect(discoveries / trials).toBeLessThan(each * 1.12);
    });

    it("gives each explorer their own roll: adding someone changes nobody else's", () => {
      const certain = {
        ...ruleset,
        stoneAge: { ...ruleset.stoneAge, exploreDiscoveryChance: 0.5 },
      };
      const found = (state: YearState) =>
        state.characters
          .filter((entry) => entry.action === "explore")
          .map((entry) =>
            rngFor(state.world.seed, state.world.year, `explore.${entry.id}`).chance(0.5),
          );
      const small = at(doing(20, "explore"), [1000]);
      const large = at([...doing(20, "explore"), ...doing(5, "explore", 500)], [1000]);
      expect(found(large).slice(0, 20)).toEqual(found(small));
      expect(run(large, certain).knowledge.discoveries).toBeGreaterThanOrEqual(
        run(small, certain).knowledge.discoveries,
      );
    });

    it("gives no knowledge without explorers, and takes the amount from the ruleset", () => {
      expect(run(at(doing(50, "work"))).knowledge).toEqual({ discoveries: 0, gained: 0, total: 4 });
      const sure = {
        ...ruleset,
        stoneAge: { ...ruleset.stoneAge, exploreDiscoveryChance: 1, knowledgePerDiscovery: 3 },
        // No land to find, so every discovery is knowledge.
        explore: { ...ruleset.explore, regionShare: 0 },
      };
      expect(run(at(doing(5, "explore"), [100]), sure).knowledge).toEqual({
        discoveries: 5,
        gained: 15,
        total: 19,
      });
    });
  });

  describe("stability", () => {
    it("rises in a surplus year and falls in a deficit year, between 0 and 100", () => {
      expect(run(at(doing(10, "work"))).stability).toMatchObject({
        before: 60,
        after: 65,
        changes: { hunger: 0, missedTurns: 0, crowding: 0, surplus: 0, recovery: 5 },
      });
      expect(run(at(doing(10, "learn"))).stability).toMatchObject({
        before: 60,
        after: 20,
        changes: { hunger: -40, recovery: 0 },
      });

      expect(nextStability(98, { needed: 10, shortfall: 0 }, ruleset)).toBe(100);
      // Half the food missing: half the penalty of 40.
      expect(nextStability(60, { needed: 10, shortfall: 5 }, ruleset)).toBe(40);
      expect(nextStability(10, { needed: 10, shortfall: 10 }, ruleset)).toBe(0);
      expect(nextStability(60, { needed: 0, shortfall: 0 }, ruleset)).toBe(65);
    });

    it("stays within bounds over many hungry and many fed years", () => {
      let value = 50;
      for (let year = 0; year < 50; year++) {
        value = nextStability(value, { needed: 10, shortfall: 10 }, ruleset);
        expect(value).toBeGreaterThanOrEqual(0);
      }
      for (let year = 0; year < 50; year++) {
        value = nextStability(value, { needed: 10, shortfall: 0 }, ruleset);
        expect(value).toBeLessThanOrEqual(100);
      }
      expect(value).toBe(100);
    });
  });

  it("gathers less while a cataclysm's effect lasts, and normally once it has passed", () => {
    const hurt = { outputMultiplier: 0.5, outputPenaltyUntilYear: 9 };
    expect(run(world(doing(10, "work"), { year: 9, ...hurt })).food).toMatchObject({
      produced: 10,
      outputMultiplier: 0.5,
    });
    expect(run(world(doing(10, "work"), { year: 10, ...hurt })).food).toMatchObject({
      produced: 20,
      outputMultiplier: 1,
    });
  });

  it("keeps food to a fixed precision, so rounding errors cannot build up", () => {
    // 0.65 x 20 is 13.000000000000002 in floating point.
    const hurt = { outputMultiplier: 0.65, outputPenaltyUntilYear: 60 };
    expect(run(world(doing(10, "work"), hurt)).food.produced).toBe(13);
    expect(roundFood(0.1 + 0.2)).toBe(0.3);
    expect(roundFood(12.3456)).toBe(12.346);

    // Three hundred years of awkward fractions end on the grid.
    const awkward: Ruleset = {
      ...ruleset,
      stoneAge: { ...ruleset.stoneAge, workFood: 1.1, restFood: 0.3, reserveCapYears: 1000 },
    };
    let state = world([...doing(7, "work"), ...doing(3, "rest", 20)], hurt);
    for (let year = 0; year < 300; year++) {
      const result = run(state, awkward);
      state = { ...state, regions: [{ ...state.regions[0]!, foodReserve: result.food.reserve }] };
    }
    expect(roundFood(state.regions[0]!.foodReserve)).toBe(state.regions[0]!.foodReserve);
  });

  it("takes every number from the ruleset", () => {
    const richer: Ruleset = {
      ...ruleset,
      stoneAge: { ...ruleset.stoneAge, workFood: 5, foodPerPerson: 2 },
    };
    expect(run(at(doing(10, "work")), richer).food).toMatchObject({
      produced: 50,
      consumed: 20,
      reserve: 30,
    });
  });

  describe("as a step of the year", () => {
    const step = (state: YearState) => tally.run(state, stepContext(state.world, "tally", ruleset));

    it("moves food, knowledge and stability into the world", () => {
      const after = step(at([...doing(9, "work"), ...doing(1, "learn", 30)], [1]));
      // 1 + 18 gathered - 10 eaten - 0.5 used by the learner.
      expect(after.regions[0]!.foodReserve).toBe(8.5);
      expect(after.world).toMatchObject({ knowledge: 4, stability: 65 });
    });

    it("publishes totals only, never how many chose each action or who", () => {
      const after = step(
        at([...doing(3, "work"), ...doing(2, "rest", 10), ...doing(1, "explore", 20)]),
      );
      expect(Object.keys(after.summary.tally as object).sort()).toEqual([
        "food",
        "indicators",
        "knowledge",
        "labour",
        "shared",
        "stability",
      ]);
      expect(JSON.stringify(after.summary)).not.toMatch(
        /actionCounts|"work"|"rest"|"explore"|lineage/,
      );
    });

    it("kills nobody and changes no character", () => {
      const state = at(doing(10, "learn"));
      expect(step(state).characters).toEqual(state.characters);
    });

    it("is the same on a replay", () => {
      const state = at([...doing(60, "explore"), ...doing(40, "work", 100)], [12]);
      expect(step(state)).toEqual(step(state));
    });
  });
});
