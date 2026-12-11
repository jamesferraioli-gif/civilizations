import { describe, expect, it } from "vitest";
import {
  RULESET_DEFAULTS,
  type Ruleset,
  type YearActionType,
  type YearCharacter,
  type YearState,
  nextStability,
  rngFor,
  tally,
  tallyRegion,
} from "./index";

const ruleset: Ruleset = RULESET_DEFAULTS;

const region = (id: number, foodReserve = 0) => ({
  id,
  name: `Region ${id}`,
  terrain: "river_valley",
  capacity: 150,
  discovered: true,
  foodReserve,
});

let nextId = 1;
const people = (count: number, action: YearActionType, regionId = 1): YearCharacter[] =>
  Array.from({ length: count }, () => ({
    id: nextId++,
    lineageId: nextId,
    regionId,
    bornYear: 1,
    gold: 0,
    missedTurns: 0,
    action,
    submitted: true,
    dilemmaAnswer: null,
    targetRegionId: null,
    targetProjectId: null,
    alive: true,
    causeOfDeath: null,
  }));

const world = (characters: YearCharacter[], reserves: number[] = [0]): YearState => ({
  world: { id: 1, year: 8, era: 1, seed: 31, knowledge: 4, stability: 60, lastCataclysmYear: null },
  regions: reserves.map((reserve, index) => region(index + 1, reserve)),
  characters,
  queue: [],
  births: [],
  summary: {},
});

const run = (state: YearState, rules: Ruleset = ruleset) =>
  tally.run(state, { ruleset: rules, rng: rngFor(state.world.seed, state.world.year, "tally") });

describe("the year's tally", () => {
  it("starts from the Stone Age numbers in the ruleset", () => {
    expect(ruleset.stoneAge).toMatchObject({
      workFood: 2,
      restFood: 0.25,
      exploreFoodCost: 0.5,
      foodPerPerson: 1,
    });
  });

  it("totals food produced and needed for a region", () => {
    // 10 work, 4 rest, 2 explore, 3 build, 1 learn.
    const actions = [
      ...Array(10).fill("work"),
      ...Array(4).fill("rest"),
      ...Array(2).fill("explore"),
      ...Array(3).fill("build"),
      "learn",
    ];
    expect(tallyRegion(region(1, 5), actions, ruleset)).toEqual({
      regionId: 1,
      people: 20,
      produced: 21, // 10 x 2 + 4 x 0.25
      needed: 21, // 20 people x 1, plus 2 x 0.5 for exploring
      shortfall: 0,
      reserve: 5,
    });
  });

  it("adds a surplus to the reserve", () => {
    const after = run(world(people(10, "work"), [3]));
    // 20 produced, 10 eaten.
    expect(after.regions[0]!.foodReserve).toBe(13);
    expect(after.summary.tally).toMatchObject({
      food: { produced: 20, needed: 10, shortfall: 0, reserve: 13 },
    });
  });

  it("draws down the reserve, then records a shortfall, and the reserve never goes below zero", () => {
    // 10 people, nobody produces food.
    const covered = run(world(people(10, "build"), [25]));
    expect(covered.regions[0]!.foodReserve).toBe(15);
    expect(covered.summary.tally).toMatchObject({ food: { shortfall: 0 } });

    const short = run(world(people(10, "build"), [4]));
    expect(short.regions[0]!.foodReserve).toBe(0);
    expect(short.summary.tally).toMatchObject({ food: { produced: 0, needed: 10, shortfall: 6 } });
  });

  it("feeds each region from its own food only", () => {
    const state = world([...people(10, "work", 1), ...people(10, "learn", 2)], [0, 2]);
    const after = run(state);
    // Region 1 has plenty. Region 2 starves beside it.
    expect(after.regions.map((entry) => entry.foodReserve)).toEqual([10, 0]);
    expect(after.summary.tally).toMatchObject({
      food: { produced: 20, needed: 20, shortfall: 8, reserve: 10 },
    });
  });

  it("does not count the dead", () => {
    const dead = people(5, "work").map((entry) => ({ ...entry, alive: false }));
    const after = run(world([...people(4, "work"), ...dead]));
    expect(after.summary.tally).toMatchObject({ food: { produced: 8, needed: 4 } });
  });

  it("counts labour from Build", () => {
    const after = run(world([...people(7, "build"), ...people(20, "work")]));
    expect(after.summary.tally).toMatchObject({ labour: 7 });
  });

  it("turns Explore discoveries into knowledge, at about the ruleset's chance", () => {
    let discoveries = 0;
    const trials = 400;
    for (let seed = 1; seed <= trials; seed++) {
      const state = { ...world(people(100, "explore"), [1000]) };
      const after = tally.run(
        { ...state, world: { ...state.world, seed } },
        { ruleset, rng: rngFor(seed, 8, "tally") },
      );
      const summary = after.summary.tally as {
        knowledge: { discoveries: number; gained: number; total: number };
      };
      discoveries += summary.knowledge.discoveries;
      expect(summary.knowledge.gained).toBe(summary.knowledge.discoveries);
      expect(after.world.knowledge).toBe(4 + summary.knowledge.discoveries);
      expect(summary.knowledge.total).toBe(after.world.knowledge);
    }
    // 2 percent of 100 explorers.
    expect(discoveries / trials).toBeGreaterThan(1.75);
    expect(discoveries / trials).toBeLessThan(2.25);
  });

  it("gives no knowledge without explorers", () => {
    const after = run(world(people(50, "work")));
    expect(after.world.knowledge).toBe(4);
    expect(after.summary.tally).toMatchObject({
      knowledge: { discoveries: 0, gained: 0, total: 4 },
    });
  });

  it("raises stability in a fed year and lowers it in a hungry one, within its bounds", () => {
    expect(nextStability(60, { needed: 10, shortfall: 0 }, ruleset)).toBe(65);
    expect(nextStability(98, { needed: 10, shortfall: 0 }, ruleset)).toBe(100);
    // Half the food missing: half the penalty of 40.
    expect(nextStability(60, { needed: 10, shortfall: 5 }, ruleset)).toBe(40);
    expect(nextStability(60, { needed: 10, shortfall: 10 }, ruleset)).toBe(20);
    expect(nextStability(10, { needed: 10, shortfall: 10 }, ruleset)).toBe(0);
    // An empty world does not starve.
    expect(nextStability(60, { needed: 0, shortfall: 0 }, ruleset)).toBe(65);

    const fed = run(world(people(10, "work")));
    expect(fed.world.stability).toBe(65);
    expect(fed.summary.tally).toMatchObject({ stability: { before: 60, after: 65 } });
    const hungry = run(world(people(10, "learn")));
    expect(hungry.world.stability).toBe(20);
  });

  it("takes every number from the ruleset", () => {
    const richer: Ruleset = {
      ...ruleset,
      stoneAge: { ...ruleset.stoneAge, workFood: 5, foodPerPerson: 2 },
    };
    const after = run(world(people(10, "work")), richer);
    expect(after.summary.tally).toMatchObject({ food: { produced: 50, needed: 20, reserve: 30 } });
  });

  it("publishes totals only, never how many chose each action", () => {
    const after = run(world([...people(3, "work"), ...people(2, "rest"), ...people(1, "explore")]));
    expect(Object.keys(after.summary.tally as object).sort()).toEqual([
      "food",
      "knowledge",
      "labour",
      "stability",
    ]);
    expect(JSON.stringify(after.summary)).not.toMatch(/work|rest|explore|lineage/);
  });

  it("kills nobody and changes no character", () => {
    const state = world(people(10, "learn"));
    expect(run(state).characters).toEqual(state.characters);
  });

  it("is the same on a replay", () => {
    const state = world([...people(60, "explore"), ...people(40, "work")], [12]);
    expect(run(state)).toEqual(run(state));
  });
});
