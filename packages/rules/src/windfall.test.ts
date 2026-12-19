import { describe, expect, it } from "vitest";
import {
  RULESET_DEFAULTS,
  type Ruleset,
  WINDFALL_NAMES,
  WINDFALL_STEP,
  WINDFALL_TYPES,
  type WindfallType,
  admitFromQueue,
  birthsAllowed,
  cataclysm,
  combinedModifiers,
  computeEarnings,
  deployedRegistry,
  eraOf,
  isActive,
  pickWindfallType,
  rngFor,
  rollCataclysm,
  rollWindfall,
  runYearSteps,
  sizeAttrition,
  stepContext,
  tallyYear,
  windfall,
  windfallYears,
  windfallsPossible,
} from "./index";
import { crowd, doing, world } from "./test-support";

const ruleset: Ruleset = RULESET_DEFAULTS;
/** A ruleset in which a windfall comes every year, and it is always the one named. */
const always = (type: WindfallType): Ruleset => ({
  ...ruleset,
  windfall: {
    ...ruleset.windfall,
    dailyChance: 1,
    weights: Object.fromEntries(
      WINDFALL_TYPES.map((t) => [t, t === type ? 1 : 0]),
    ) as Ruleset["windfall"]["weights"],
  },
});
const run = (state: ReturnType<typeof world>, rules: Ruleset) =>
  windfall.run(state, stepContext(state.world, windfall.name, rules));
const inYear = <T extends ReturnType<typeof world>>(state: T, year: number): T => ({
  ...state,
  world: { ...state.world, year },
});

describe("the windfall roll", () => {
  it("comes on 1.3 to 1.7 percent of 100,000 seeded daily rolls", () => {
    let came = 0;
    const rolls = 100_000;
    for (let year = 1; year <= rolls; year++) {
      if (rollWindfall(rngFor(9, year, `${WINDFALL_STEP}.roll`), ruleset)) came++;
    }
    expect(came / rolls).toBeGreaterThan(0.013);
    expect(came / rolls).toBeLessThan(0.017);
  });

  it("makes the golden age the least frequent of the six", () => {
    const counts = Object.fromEntries(WINDFALL_TYPES.map((type) => [type, 0])) as Record<
      WindfallType,
      number
    >;
    for (let year = 1; year <= 60_000; year++) {
      counts[pickWindfallType(rngFor(9, year, `${WINDFALL_STEP}.type`), ruleset)!]++;
    }
    expect(WINDFALL_TYPES).toHaveLength(6);
    for (const type of WINDFALL_TYPES) {
      expect(counts[type], type).toBeGreaterThan(0);
      if (type !== "golden_age") expect(counts.golden_age).toBeLessThan(counts[type]);
    }
  });

  it("uses its own random stream: the cataclysm roll is the same with windfalls or without", () => {
    for (let year = 1; year <= 2000; year++) {
      const state = world(crowd(40), { year, seed: 31 });
      const alone = cataclysm.run(state, stepContext(state.world, cataclysm.name, ruleset));
      const afterWindfall = cataclysm.run(
        run(state, always("bumper_harvest")),
        stepContext(state.world, cataclysm.name, ruleset),
      );
      expect(afterWindfall.cataclysm, `year ${year}`).toEqual(alone.cataclysm);
      expect(
        rollCataclysm({ year, lastCataclysmYear: null }, ruleset, (key) =>
          rngFor(31, year, `cataclysm.${key}`),
        ),
      ).toEqual(
        rollCataclysm({ year, lastCataclysmYear: null }, always("golden_age"), (key) =>
          rngFor(31, year, `cataclysm.${key}`),
        ),
      );
    }
  });

  it("rolls the same for the same world and year", () => {
    for (let year = 1; year <= 300; year++) {
      const state = world(crowd(10), { year });
      expect(run(state, ruleset)).toEqual(run(state, ruleset));
    }
  });

  it("holds back a rich find until gold exists", () => {
    expect(windfallsPossible(1, ruleset)).not.toContain("rich_find");
    expect(windfallsPossible(ruleset.gold.paidFromEra, ruleset)).toContain("rich_find");
    for (let year = 1; year <= 300; year++) {
      const type = pickWindfallType(rngFor(1, year, "t"), ruleset, windfallsPossible(1, ruleset));
      expect(type).not.toBe("rich_find");
    }
  });

  it("brings nothing to a world with nobody in it", () => {
    const empty = run(world([]), always("baby_boom"));
    expect(empty.windfall).toBeNull();
    expect(empty.modifiers ?? []).toHaveLength(0);
  });
});

describe("each windfall", () => {
  it("bumper harvest: food output up by half for exactly one year, then it stops", () => {
    const struck = run(world(doing(100, "work")), always("bumper_harvest"));
    expect(struck.windfall).toEqual({ type: "bumper_harvest", endsYear: 51 });
    const food = (year: number) =>
      tallyYear(inYear(struck, year), ruleset, (key) => rngFor(1, year, key)).food.produced;
    const ordinary = tallyYear(world(doing(100, "work")), ruleset, (key) => rngFor(1, 50, key)).food
      .produced;
    expect(food(50)).toBe(ordinary);
    expect(food(51)).toBeCloseTo(ordinary * 1.5, 6);
    expect(food(52)).toBe(ordinary);
  });

  it("mild decade: attrition tolls are lower for exactly ten years, ending in the strike year plus ten", () => {
    const struck = run(world(crowd(100)), always("mild_decade"));
    expect(struck.windfall).toEqual({ type: "mild_decade", endsYear: 60 });
    const relief = (year: number) => combinedModifiers(inYear(struck, year)).attritionToll;
    expect(relief(50)).toBe(1);
    for (let year = 51; year <= 60; year++) {
      expect(relief(year), `year ${year}`).toBe(ruleset.windfall.mildDecade.attritionMultiplier);
    }
    expect(relief(61)).toBe(1);
    const fired = [{ trigger: "density" as const, imbalance: 1 }];
    const plain = sizeAttrition(fired, 1, ruleset, rngFor(1, 1, "luck"));
    const mild = sizeAttrition(fired, 1, ruleset, rngFor(1, 1, "luck"), relief(55));
    expect(mild.finalToll).toBeCloseTo(
      plain.finalToll * ruleset.windfall.mildDecade.attritionMultiplier,
      10,
    );
    expect(mild.luck).toBe(plain.luck);
  });

  it("great discovery: one jump in knowledge, a share of the next era's target, and never a lasting effect", () => {
    const state = world(crowd(100), { knowledge: 3 });
    const struck = run(state, always("great_discovery"));
    const jump = Math.max(
      Math.round(eraOf(null, 2).knowledgeTarget * ruleset.windfall.greatDiscovery.targetShare),
      1,
    );
    expect(jump).toBeGreaterThan(0);
    expect(struck.world.knowledge).toBe(3 + jump);
    expect(struck.modifiers ?? []).toHaveLength(0);
    expect(struck.summary.windfall).toMatchObject({ type: "great_discovery", knowledge: jump });
    // Run again from where the year began: the same jump, once. Nothing is added twice.
    expect(run(state, always("great_discovery")).world.knowledge).toBe(3 + jump);
  });

  it("baby boom: twice the births each year for three years, so the queue drains twice as fast", () => {
    const struck = run(world(crowd(200)), always("baby_boom"));
    expect(struck.windfall).toEqual({ type: "baby_boom", endsYear: 53 });
    const queue = Array.from({ length: 500 }, (_, index) => ({ lineageId: 1000 + index }));
    const born = (year: number) =>
      admitFromQueue({ ...inYear(struck, year), queue }, ruleset).length;
    const ordinary = admitFromQueue({ ...world(crowd(200)), queue }, ruleset).length;
    expect(born(50)).toBe(ordinary);
    for (const year of [51, 52, 53]) expect(born(year), `year ${year}`).toBe(ordinary * 2);
    expect(born(54)).toBe(ordinary);
  });

  it("baby boom: multiplies births per year, not the queue", () => {
    const base = { living: 200, cap: 10_000, queueLength: 500 };
    expect(birthsAllowed({ ...base, boom: 2 }, ruleset)).toBe(birthsAllowed(base, ruleset) * 2);
  });

  it("rich find: the ruleset's gold, once, to every living character", () => {
    const people = crowd(30, (index) => ({
      gold: index,
      alive: index !== 0,
      causeOfDeath: index === 0 ? "x" : null,
    }));
    const struck = run(world(people, { era: 3 }), always("rich_find"));
    const { gold } = ruleset.windfall.richFind;
    expect(gold).toBeGreaterThan(0);
    const entries = (struck.goldEntries ?? []).filter((entry) => entry.reason === "rich_find");
    expect(entries).toHaveLength(29);
    expect(entries.every((entry) => entry.amount === gold)).toBe(true);
    expect(struck.characters[0]!.gold).toBe(0);
    expect(struck.characters[5]!.gold).toBe(5 + gold);
    expect(struck.modifiers ?? []).toHaveLength(0);
  });

  it("golden age: five years of double knowledge and 1 extra gold for a year's work", () => {
    const struck = run(world(crowd(100), { era: 3 }), always("golden_age"));
    expect(struck.windfall).toEqual({ type: "golden_age", endsYear: 55 });
    const lasting = (year: number) => combinedModifiers(inYear(struck, year));
    expect(lasting(50)).toMatchObject({ knowledge: 1, workGold: 0 });
    for (let year = 51; year <= 55; year++) {
      expect(lasting(year), `year ${year}`).toMatchObject({ knowledge: 2, workGold: 1 });
    }
    expect(lasting(56)).toMatchObject({ knowledge: 1, workGold: 0 });
  });

  it("golden age: knowledge from the same discoveries is doubled", () => {
    const explorers = doing(3000, "explore");
    const struck = run(world(explorers, { era: 3 }), always("golden_age"));
    const gained = (state: ReturnType<typeof world>, year: number) =>
      tallyYear(inYear(state, year), ruleset, (key) => rngFor(1, 51, key)).knowledge.gained;
    const ordinary = gained(world(explorers, { era: 3 }), 51);
    expect(ordinary).toBeGreaterThan(0);
    expect(gained(struck, 51)).toBe(ordinary * 2);
  });

  it("golden age: the gold goes to those who worked, never to a year of Rest or Learn", () => {
    const pay = (action: "work" | "explore" | "build" | "rest" | "learn" | "migrate") =>
      computeEarnings(
        { id: 1, alive: true, action, dilemmaAnswer: null },
        {
          earning: true,
          deficit: false,
          discoveries: 0,
          goalsCompleted: 0,
          commonGoodCarried: null,
          goldenAgePay: 1,
        },
        ruleset,
      ).filter((entry) => entry.reason === "golden_age");
    for (const action of ["work", "explore", "build", "migrate"] as const) {
      expect(pay(action), action).toEqual([{ characterId: 1, amount: 1, reason: "golden_age" }]);
    }
    expect(pay("rest")).toEqual([]);
    expect(pay("learn")).toEqual([]);
  });

  it("golden age: paid through the ledger each year it lasts, and not in the year it begins", () => {
    const calm: Ruleset = {
      ...always("golden_age"),
      cataclysm: { ...ruleset.cataclysm, dailyChance: 0 },
    };
    const people = [...doing(10, "work"), ...doing(10, "rest", 11)];
    const first = runYearSteps(
      world(people, { era: 3, eraStartedYear: 1 }, [100_000]),
      deployedRegistry(),
      calm,
    );
    const golden = (state: typeof first) =>
      (state.goldEntries ?? []).filter((entry) => entry.reason === "golden_age");
    expect(golden(first)).toHaveLength(0);
    const second = runYearSteps(
      { ...inYear(first, 51), goldEntries: [], summary: {}, births: [] },
      deployedRegistry(),
      { ...calm, windfall: { ...calm.windfall, dailyChance: 0 } },
    );
    const paid = golden(second);
    expect(paid.length).toBeGreaterThan(0);
    const workers = new Set(
      second.characters.filter((c) => c.alive && c.action === "work").map((c) => c.id),
    );
    expect(paid.every((entry) => workers.has(entry.characterId) && entry.amount === 1)).toBe(true);
    expect(paid).toHaveLength(workers.size);
  });
});

describe("windfalls together", () => {
  it("lets different windfalls overlap, and ignores a repeat of one still running", () => {
    let state = run(world(crowd(50), { era: 3 }), always("mild_decade"));
    state = run(inYear(state, 52), always("golden_age"));
    expect(state.modifiers!.map((modifier) => modifier.type)).toEqual([
      "mild_decade",
      "golden_age",
    ]);
    expect(combinedModifiers(inYear(state, 54))).toMatchObject({
      knowledge: 2,
      attritionToll: ruleset.windfall.mildDecade.attritionMultiplier,
    });

    const again = run({ ...inYear(state, 55), summary: {} }, always("mild_decade"));
    expect(again.modifiers).toHaveLength(2);
    expect(again.windfall).toBeNull();
    expect(again.summary.windfall).toBeUndefined();
    // Once the first has run out, another can begin.
    const later = run(inYear(state, 61), always("mild_decade"));
    expect(later.modifiers).toHaveLength(3);
  });

  it("keeps how long each lasts as an end year, never a countdown", () => {
    const struck = run(world(crowd(50)), always("baby_boom"));
    const modifier = struck.modifiers![0]!;
    expect(modifier).toMatchObject({ fromYear: 50, endsYear: 53 });
    expect([50, 51, 53, 54].map((year) => isActive(modifier, year))).toEqual([
      false,
      true,
      true,
      false,
    ]);
    expect(windfallYears("bumper_harvest", ruleset)).toBe(1);
    expect(windfallYears("mild_decade", ruleset)).toBe(10);
    expect(windfallYears("baby_boom", ruleset)).toBe(3);
    expect(windfallYears("golden_age", ruleset)).toBe(5);
    expect(windfallYears("great_discovery", ruleset)).toBe(0);
    expect(windfallYears("rich_find", ruleset)).toBe(0);
  });

  it("names the windfall in the year's public result", () => {
    const struck = run(world(crowd(50)), always("bumper_harvest"));
    expect(struck.summary.windfall).toEqual({
      type: "bumper_harvest",
      name: WINDFALL_NAMES.bumper_harvest,
      year: 50,
      endsYear: 51,
    });
  });

  it("tells attrition when a surplus came from a windfall", () => {
    const calm: Ruleset = {
      ...ruleset,
      cataclysm: { ...ruleset.cataclysm, dailyChance: 0 },
      windfall: { ...ruleset.windfall, dailyChance: 0 },
    };
    const state = {
      ...world(doing(100, "work"), { year: 51 }, [100_000]),
      modifiers: [
        {
          source: "windfall" as const,
          type: "bumper_harvest",
          fromYear: 50,
          endsYear: 51,
          values: { foodOutput: 1.5 },
        },
      ],
    };
    const after = runYearSteps(state, deployedRegistry(), calm);
    expect(after.summary.attrition).toMatchObject({ surplusFromWindfall: true });
    const without = runYearSteps({ ...state, modifiers: [] }, deployedRegistry(), calm);
    expect(without.summary.attrition as object).not.toHaveProperty("surplusFromWindfall");
  });
});
