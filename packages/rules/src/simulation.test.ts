import { describe, expect, it } from "vitest";
import {
  RULESET_DEFAULTS,
  type Ruleset,
  type YearCharacter,
  type YearState,
  births,
  createStepRegistry,
  killCharacters,
  livingCharacters,
  populationCap,
  registerStep,
  runYearSteps,
} from "./index";

/**
 * A whole world played forward in memory, the way the worker plays it, to prove
 * that resolution is deterministic and stays inside the founder's numbers.
 *
 * The mortality handler here is a stand-in: the real rules for who dies arrive
 * with their own parts and register in the same place.
 */

interface World {
  state: YearState;
  nextId: number;
  history: { year: number; living: number; births: number; deaths: number; gold: number }[];
}

function newWorld(seed: number, queued: number): World {
  return {
    state: {
      world: { id: 1, year: 1, era: 1, seed },
      regions: [
        {
          id: 1,
          name: "Homeland",
          terrain: "river_valley",
          capacity: 150,
          discovered: true,
          foodReserve: 0,
        },
      ],
      characters: [],
      queue: Array.from({ length: queued }, (_, index) => ({ lineageId: index + 1 })),
      births: [],
      summary: {},
    },
    nextId: 1,
    history: [],
  };
}

function registry(mortality: number) {
  const steps = createStepRegistry();
  registerStep(steps, "births", births);
  registerStep(steps, "attrition", {
    name: "sickness",
    run: (state, { rng }) =>
      killCharacters(
        state,
        livingCharacters(state)
          .filter(() => rng.chance(mortality))
          .map((character) => character.id),
        "sickness",
      ),
  });
  return steps;
}

/** Resolves one year and applies it, as the worker's save does. */
function advance(world: World, ruleset: Ruleset, mortality: number): World {
  const after = runYearSteps(world.state, registry(mortality), ruleset);
  const survivors = after.characters.filter((character) => character.alive);
  const dead = after.characters.filter((character) => !character.alive);
  const born = new Set(after.births.map((birth) => birth.lineageId));

  let nextId = world.nextId;
  const newborns: YearCharacter[] = after.births.map((birth) => ({
    id: nextId++,
    lineageId: birth.lineageId,
    regionId: birth.regionId,
    bornYear: after.world.year,
    gold: 0,
    missedTurns: 0,
    action: "work",
    submitted: true,
    dilemmaAnswer: null,
    targetRegionId: null,
    targetProjectId: null,
    alive: true,
    causeOfDeath: null,
  }));

  return {
    state: {
      ...after,
      world: { ...after.world, year: after.world.year + 1 },
      characters: [...survivors, ...newborns],
      // The dead go to the back of the one queue.
      queue: [
        ...after.queue.filter((entry) => !born.has(entry.lineageId)),
        ...dead.map((character) => ({ lineageId: character.lineageId })),
      ],
      births: [],
      summary: {},
    },
    nextId,
    history: [
      ...world.history,
      {
        year: after.world.year,
        living: survivors.length + newborns.length,
        births: newborns.length,
        deaths: dead.length,
        gold: survivors.reduce((total, character) => total + character.gold, 0),
      },
    ],
  };
}

function play(
  seed: number,
  years: number,
  options: { queued?: number; mortality?: number; ruleset?: Ruleset } = {},
) {
  const ruleset = options.ruleset ?? RULESET_DEFAULTS;
  let world = newWorld(seed, options.queued ?? 400);
  for (let year = 0; year < years; year++)
    world = advance(world, ruleset, options.mortality ?? 0.03);
  return world;
}

describe("a world played forward", () => {
  it("is deterministic: the same seed gives the same 200 years, to the last character", () => {
    const first = play(20261209, 200);
    const second = play(20261209, 200);
    expect(second.history).toEqual(first.history);
    expect(second.state).toEqual(first.state);
  });

  it("differs with a different seed", () => {
    const first = play(1, 120);
    const second = play(2, 120);
    expect(second.history).not.toEqual(first.history);
  });

  it("replays a single year exactly from the same starting state", () => {
    const world = play(77, 60);
    const once = advance(world, RULESET_DEFAULTS, 0.03);
    const again = advance(world, RULESET_DEFAULTS, 0.03);
    expect(again).toEqual(once);
  });

  it("starts with the founding band, then never exceeds 5% births a year, rounded up", () => {
    const world = play(5, 150, { mortality: 0.02 });
    expect(world.history[0]).toMatchObject({ year: 1, births: 20 });

    let livingBefore = 0;
    for (const year of world.history) {
      if (livingBefore > 0) {
        const limit = livingBefore < 20 ? 1 : Math.ceil(livingBefore * 0.05 - 1e-9);
        expect(year.births, `year ${year.year}`).toBeLessThanOrEqual(limit);
      }
      livingBefore = year.living;
    }
  });

  it("never passes the population cap, and never has a negative population", () => {
    const small: Ruleset = {
      ...RULESET_DEFAULTS,
      births: { ...RULESET_DEFAULTS.births, populationCapByEra: { "1": 60 } },
    };
    const world = play(9, 300, { ruleset: small, mortality: 0.01, queued: 2000 });
    const cap = populationCap(small, 1);
    for (const year of world.history) {
      // Births are held to the cap as it stood before the year's deaths.
      expect(year.living).toBeLessThanOrEqual(cap);
      expect(year.living).toBeGreaterThanOrEqual(0);
    }
    expect(Math.max(...world.history.map((year) => year.living))).toBeGreaterThan(cap * 0.8);
  });

  it("keeps one life per lineage: nobody is both living and queued, and no lineage is lost", () => {
    const world = play(31, 250, { queued: 300, mortality: 0.05 });
    const living = world.state.characters.map((character) => character.lineageId);
    const queued = world.state.queue.map((entry) => entry.lineageId);
    expect(new Set(living).size).toBe(living.length);
    expect(new Set(queued).size).toBe(queued.length);
    expect(living.filter((lineage) => queued.includes(lineage))).toEqual([]);
    expect(living.length + queued.length).toBe(300);
  });

  it("pays each survivor one gold a year, and a new life starts with none", () => {
    const world = play(13, 40, { mortality: 0 });
    for (const character of world.state.characters) {
      // Born in year N, first paid in year N+1, last paid in year 40.
      expect(character.gold).toBe(40 - character.bornYear);
    }
    const mortal = play(13, 80, { mortality: 0.08, queued: 60 });
    const reborn = mortal.state.characters.filter((character) => character.bornYear > 1);
    expect(reborn.length).toBeGreaterThan(0);
    for (const character of reborn) expect(character.gold).toBe(80 - character.bornYear);
  });

  it("recovers slowly from near extinction: one birth a year below twenty living", () => {
    // A plague takes all but three in year 30.
    let world = play(3, 29, { mortality: 0 });
    const steps = registry(0);
    registerStep(steps, "cataclysmAndWindfall", {
      name: "plague",
      run: (state) =>
        killCharacters(
          state,
          livingCharacters(state)
            .slice(3)
            .map((character) => character.id),
          "plague",
        ),
    });
    const after = runYearSteps(world.state, steps, RULESET_DEFAULTS);
    expect(livingCharacters(after)).toHaveLength(3);

    world = {
      ...world,
      state: {
        ...world.state,
        world: { ...world.state.world, year: 31 },
        characters: livingCharacters(after),
        queue: Array.from({ length: 200 }, (_, index) => ({ lineageId: 5000 + index })),
      },
    };
    for (let year = 0; year < 10; year++) world = advance(world, RULESET_DEFAULTS, 0);
    expect(world.history.slice(-10).map((year) => year.births)).toEqual(Array(10).fill(1));
    expect(world.history.at(-1)!.living).toBe(13);
  });

  it("starts from the founder's numbers", () => {
    expect(RULESET_DEFAULTS).toMatchObject({
      turn: { defaultAction: "work" },
      risk: { missedTurnMultiplier: 2, sicknessBaseChance: 0.01, probabilityCap: 0.9 },
      cataclysm: { dailyChance: 0.008, lockoutDays: 30 },
      windfall: { dailyChance: 0.015 },
      attrition: { luckMin: 0.6, luckMax: 1.4, stackingCap: 0.75 },
      births: { yearlyRate: 0.05, childhoodYears: 3, minBirths: 1 },
      gold: { survivorPay: 1 },
    });
  });
});
