import { describe, expect, it } from "vitest";
import {
  RULESET_DEFAULTS,
  type Ruleset,
  type TriggerState,
  type YearCharacter,
  type YearState,
  attrition,
  birthsAllowed,
  cataclysm,
  createStepRegistry,
  crowdingCapacity,
  evaluateTriggers,
  foodImbalance,
  births,
  neglectSickness,
  nextStability,
  registerStep,
  rngFor,
  runYearSteps,
  starvation,
  starvationToll,
  stepContext,
  tally,
} from "./index";

/**
 * Hard times: hunger kills, famines have no children, unrest slows births, and
 * stability answers to more than food. Then a whole world played forward under
 * different play, to show good play grows, bad years hurt, and neglect ends it.
 */

const ruleset: Ruleset = RULESET_DEFAULTS;

const character = (id: number, overrides: Partial<YearCharacter> = {}): YearCharacter => ({
  id,
  lineageId: id,
  regionId: 1,
  bornYear: 1,
  gold: 0,
  missedTurns: 0,
  action: "work",
  submitted: true,
  dilemmaAnswer: null,
  targetRegionId: null,
  targetProjectId: null,
  alive: true,
  causeOfDeath: null,
  ...overrides,
});

const world = (people: number, overrides: Partial<YearState> = {}): YearState => ({
  world: {
    id: 1,
    year: 50,
    era: 1,
    seed: 4242,
    knowledge: 0,
    stability: 100,
    lastCataclysmYear: null,
    outputMultiplier: 1,
    outputPenaltyUntilYear: null,
    peakLiving: people,
  },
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
  characters: Array.from({ length: people }, (_, index) => character(index + 1)),
  queue: [],
  births: [],
  summary: {},
  ...overrides,
});

const withShortfall = (state: YearState, shortfall: number): YearState => ({
  ...state,
  summary: { ...state.summary, tally: { food: { shortfall } } },
});

describe("starvation", () => {
  it("starves a third of the missing share: 30% short starves a tenth, capped at half", () => {
    expect(starvationToll(0, ruleset)).toBe(0);
    expect(starvationToll(0.3, ruleset)).toBeCloseTo(0.099);
    expect(starvationToll(1, ruleset)).toBeCloseTo(0.33);
    const harsh = { ...ruleset, attrition: { ...ruleset.attrition, starvationShare: 1 } };
    expect(starvationToll(0.9, harsh)).toBe(ruleset.attrition.starvationCap);
  });

  it("always costs lives in a shortfall, about the toll, and none without one", () => {
    const state = world(400);
    const fed = starvation.run(state, stepContext(state.world, "starvation", ruleset));
    expect(fed.characters.every((c) => c.alive)).toBe(true);

    // 120 of the 400 food needed was missing: 30%, so about 40 starve.
    const hungry = withShortfall(state, 120);
    const after = starvation.run(hungry, stepContext(hungry.world, "starvation", ruleset));
    const dead = after.characters.filter((c) => !c.alive);
    expect(dead.length).toBeGreaterThanOrEqual(39);
    expect(dead.length).toBeLessThanOrEqual(40);
    expect(dead.every((c) => c.causeOfDeath === "starvation")).toBe(true);
    expect(after.summary.starvation).toEqual({ toll: expect.any(Number), deaths: dead.length });
  });

  it("takes the exposed first: those who missed turns starve far more often", () => {
    let missedDead = 0;
    let keptDead = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const base = world(200, {
        characters: Array.from({ length: 200 }, (_, index) =>
          character(index + 1, index < 100 ? {} : { missedTurns: 2, submitted: false }),
        ),
      });
      const state = withShortfall({ ...base, world: { ...base.world, seed } }, 40);
      const after = starvation.run(state, stepContext(state.world, "starvation", ruleset));
      for (const c of after.characters) {
        if (c.alive) continue;
        if (c.missedTurns > 0) missedDead++;
        else keptDead++;
      }
    }
    expect(missedDead).toBeGreaterThan(keptDead * 2);
    expect(keptDead).toBeGreaterThan(0);
  });

  it("is the same twice for the same world, year and seed", () => {
    const state = withShortfall(world(300), 90);
    const once = starvation.run(state, stepContext(state.world, "starvation", ruleset));
    const again = starvation.run(state, stepContext(state.world, "starvation", ruleset));
    expect(again).toEqual(once);
  });
});

describe("births in hard times", () => {
  const input = { living: 200, cap: 1000, queueLength: 500, peakLiving: 200 };
  const quiet: Ruleset = { ...ruleset, births: { ...ruleset.births, queueShare: 0 } };

  it("has no children in a year the food ran short", () => {
    expect(birthsAllowed(input, quiet)).toBe(10);
    expect(birthsAllowed({ ...input, shortfall: true }, quiet)).toBe(0);
  });

  it("halves births in unrest, rounding up so a small world still has one", () => {
    expect(birthsAllowed({ ...input, unrest: true }, quiet)).toBe(5);
    expect(birthsAllowed({ ...input, living: 25, peakLiving: 25, unrest: true }, quiet)).toBe(1);
  });

  it("never holds back the founding band, nor a young world's open door", () => {
    expect(birthsAllowed({ living: 0, cap: 1000, queueLength: 50, shortfall: true }, quiet)).toBe(
      20,
    );
    expect(
      birthsAllowed(
        { living: 5, cap: 1000, queueLength: 50, peakLiving: 5, shortfall: true },
        quiet,
      ),
    ).toBe(15);
  });

  it("reads the shortfall and unrest from the year as it stands", () => {
    const state = {
      ...world(200),
      queue: Array.from({ length: 50 }, (_, i) => ({ lineageId: 900 + i })),
    };
    const run = (s: YearState) =>
      births.run(s, stepContext(s.world, "births", quiet)).births.length;
    expect(run(state)).toBe(10);
    expect(run(withShortfall(state, 1))).toBe(0);
    expect(run({ ...state, world: { ...state.world, stability: 40 } })).toBe(5);
  });
});

describe("stability under pressure", () => {
  const calm = { needed: 100, shortfall: 0 };

  it("recovers in a calm year, and tolerates a few missed turns", () => {
    expect(nextStability(80, calm, ruleset)).toBe(85);
    expect(nextStability(80, calm, ruleset, { missedShare: 0.1 })).toBe(85);
  });

  // A fed year mends 5 points whatever else presses, so each loss is net of that.
  it("falls with many missed turns: all missing loses the full penalty", () => {
    expect(nextStability(80, calm, ruleset, { missedShare: 1 })).toBe(45);
    expect(nextStability(80, calm, ruleset, { missedShare: 0.55 })).toBe(65);
  });

  it("absorbs a small pressure, so a mild surplus or a few missed turns never drain it to nothing", () => {
    // A surplus a quarter over the line costs 2.5 and the year mends 5.
    expect(nextStability(80, calm, ruleset, { surplus: 0.25 })).toBe(82.5);
    // Exactly cancelled: half over the line.
    expect(nextStability(80, calm, ruleset, { surplus: 0.5 })).toBe(80);
    // A large one still pulls it down.
    expect(nextStability(80, calm, ruleset, { surplus: 1.5 })).toBe(70);
    // Hunger mends nothing.
    expect(nextStability(80, { needed: 100, shortfall: 1 }, ruleset)).toBeLessThan(80);
  });

  it("falls with crowding and with a hoarded surplus, and pressures add up", () => {
    expect(nextStability(80, calm, ruleset, { crowding: 0.5 })).toBe(75);
    expect(nextStability(80, calm, ruleset, { crowding: 0.5, surplus: 0.5 })).toBe(70);
    expect(
      nextStability(80, { needed: 100, shortfall: 25 }, ruleset, { crowding: 0.5, surplus: 0 }),
    ).toBe(60);
  });

  it("counts missed turns in the tally", () => {
    const state = world(100, {
      characters: Array.from({ length: 100 }, (_, i) =>
        character(i + 1, i < 60 ? { submitted: false, missedTurns: 1 } : {}),
      ),
      regions: [{ ...world(1).regions[0]!, foodReserve: 200 }],
      world: { ...world(1).world, stability: 80 },
    });
    const after = tally.run(state, stepContext(state.world, "tally", ruleset));
    // 60% missed: half of the penalty above the tolerance, 40 x 0.5/0.9.
    // The year was fed, so it also mends 5.
    expect(after.world.stability).toBeCloseTo(80 - (40 * 0.5) / 0.9 + 5);
  });
});

describe("crowding only where there is somewhere to go", () => {
  it("measures the homeland against what the era allows, and any other region against its share of that", () => {
    const alone = world(10);
    expect(crowdingCapacity(alone, alone.regions[0]!, ruleset)).toBe(1000);
    const two = world(10, {
      regions: [alone.regions[0]!, { ...alone.regions[0]!, id: 2, name: "Hills", capacity: 80 }],
    });
    // The homeland still holds what the era allows; the hills hold their share of it.
    expect(crowdingCapacity(two, two.regions[0]!, ruleset)).toBe(1000);
    expect(crowdingCapacity(two, two.regions[1]!, ruleset)).toBeCloseTo((1000 * 80) / 150, 6);
  });
});

describe("the famine trigger", () => {
  const state = (reserve: number, shortfall: number): TriggerState => ({
    era: 1,
    transition: null,
    skills: [],
    food: { reserve, yearlyNeed: 100, shortfall },
    regions: [],
    stability: 100,
    stabilityMax: 100,
  });

  it("treats lean stores as a mild warning and hunger as a famine, in proportion", () => {
    expect(foodImbalance(state(0, 0), ruleset).imbalance).toBeCloseTo(0.25);
    expect(foodImbalance(state(0, 5), ruleset).imbalance).toBeCloseTo(0.25);
    expect(foodImbalance(state(0, 30), ruleset).imbalance).toBeCloseTo(0.9);
    expect(foodImbalance(state(0, 75), ruleset).imbalance).toBeCloseTo(2.25);
  });

  it("strikes a real famine most years", () => {
    let fired = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const found = evaluateTriggers(state(0, 60), ruleset, (key) =>
        rngFor(seed, 9, `attrition.${key}`),
      ).find((r) => r.trigger === "food_shortage_or_surplus")!;
      if (found.fired) fired++;
    }
    expect(fired / 400).toBeGreaterThan(0.75);
  });
});

/** A world played forward with the deployed steps, the players choosing by share. */
function playWorld(
  seed: number,
  years: number,
  policy: (year: number) => { work: number; miss: number },
  start = { people: 300, reserve: 300, queue: 150 },
): number[] {
  const steps = createStepRegistry();
  registerStep(steps, "tally", tally);
  registerStep(steps, "births", births);
  registerStep(steps, "attrition", starvation);
  registerStep(steps, "attrition", attrition);
  registerStep(steps, "attrition", neglectSickness);
  registerStep(steps, "cataclysmAndWindfall", cataclysm);

  let nextId = start.people + 1;
  let state = world(start.people, {
    regions: [{ ...world(1).regions[0]!, foodReserve: start.reserve }],
    queue: Array.from({ length: start.queue }, (_, i) => ({ lineageId: 10_000 + i })),
    world: { ...world(1).world, seed, peakLiving: start.people },
  });
  const living: number[] = [];
  for (let year = 0; year < years; year++) {
    const { work, miss } = policy(year);
    const choose = rngFor(seed, state.world.year, "test.policy");
    state = {
      ...state,
      characters: state.characters.map((c) =>
        choose.next() < miss
          ? { ...c, action: "work", submitted: false, missedTurns: c.missedTurns + 1 }
          : {
              ...c,
              action: choose.next() < work ? "work" : "rest",
              submitted: true,
              missedTurns: 0,
            },
      ),
    };
    const after = runYearSteps(state, steps, ruleset);
    const born = new Set(after.births.map((b) => b.lineageId));
    const survivors = after.characters.filter((c) => c.alive);
    const newborns = after.births.map((b) => character(nextId++, { lineageId: b.lineageId }));
    const count = survivors.length + newborns.length;
    living.push(count);
    state = {
      ...after,
      world: {
        ...after.world,
        year: after.world.year + 1,
        peakLiving: Math.max(after.world.peakLiving ?? 0, count),
      },
      characters: [...survivors, ...newborns],
      queue: [
        ...after.queue.filter((q) => !born.has(q.lineageId)),
        ...after.characters.filter((c) => !c.alive).map((c) => ({ lineageId: c.lineageId })),
      ],
      births: [],
      summary: {},
    };
  }
  return living;
}

const average = (runs: number[][], year: number) =>
  runs.reduce((total, run) => total + run[year]!, 0) / runs.length;
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];

describe("how hard it is to fail (balance)", () => {
  it("grows under good play: enough work to eat, few missed turns", () => {
    const runs = SEEDS.map((seed) => playWorld(seed, 10, () => ({ work: 0.55, miss: 0.05 })));
    expect(average(runs, 9)).toBeGreaterThan(400);
  });

  it("costs about a third over three hungry years with nothing in store, then recovers", () => {
    const runs = SEEDS.map((seed) =>
      playWorld(
        seed,
        15,
        (year) => (year < 3 ? { work: 0.25, miss: 0.05 } : { work: 0.6, miss: 0.05 }),
        { people: 300, reserve: 0, queue: 150 },
      ),
    );
    const low = average(runs, 2);
    expect(low).toBeGreaterThan(150);
    expect(low).toBeLessThan(240);
    expect(average(runs, 14)).toBeGreaterThan(low + 100);
  });

  it("is broken by neglect within a few weeks once the stores run out", () => {
    const runs = SEEDS.map((seed) => playWorld(seed, 30, () => ({ work: 0.1, miss: 0.3 })));
    // From about 400 at its height to a remnant.
    expect(Math.max(...runs.map((run) => Math.max(...run)))).toBeGreaterThan(380);
    expect(average(runs, 29)).toBeLessThan(120);
  });

  it("falls apart within about ten days if nobody works at all", () => {
    const runs = SEEDS.map((seed) => playWorld(seed, 10, () => ({ work: 0, miss: 0 })));
    expect(average(runs, 9)).toBeLessThan(20);
  });
});
