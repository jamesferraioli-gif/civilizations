import { describe, expect, it } from "vitest";
import {
  ATTRITION_TRIGGERS,
  type AttritionTrigger,
  RULESET_DEFAULTS,
  type Rng,
  type Ruleset,
  type TriggerState,
  type YearState,
  attrition,
  computeSurvivalScores,
  evaluateTriggers,
  expectedToll,
  rngFor,
  rollCataclysm,
  sicknessChance,
  sizeAttrition,
  stepContext,
  triggerChance,
} from "./index";

const ruleset: Ruleset = RULESET_DEFAULTS;

/** A civilization in balance: fed, stable, nobody crowded, no transition, no skills. */
const balanced = (overrides: Partial<TriggerState> = {}): TriggerState => ({
  era: 1,
  transition: null,
  skills: [],
  food: { reserve: 300, yearlyNeed: 100, shortfall: 0 },
  regions: [{ name: "Homeland", people: 100, capacity: 150 }],
  stability: 100,
  stabilityMax: 100,
  ...overrides,
});

const streamFor = (seed: number, year: number) => (key: string) =>
  rngFor(seed, year, `attrition.${key}`);

/** An Rng that always returns the same number: for testing the extremes exactly. */
const fixed = (value: number): Rng => ({
  next: () => value,
  int: (min) => min,
  chance: (p) => value < p,
});

const result = (state: TriggerState, trigger: AttritionTrigger, seed = 1, year = 1) =>
  evaluateTriggers(state, ruleset, streamFor(seed, year)).find((r) => r.trigger === trigger)!;

describe("attrition triggers (part 35)", () => {
  it("has the five triggers, keyed", () => {
    expect(ATTRITION_TRIGGERS).toEqual([
      "era_transition",
      "skill_out_of_band",
      "food_shortage_or_surplus",
      "density",
      "low_stability",
    ]);
    expect(Object.keys(ruleset.attrition.triggers).sort()).toEqual([...ATTRITION_TRIGGERS].sort());
  });

  it("has nothing active and no chance at all in a civilization in balance", () => {
    for (let seed = 1; seed <= 50; seed++) {
      for (const found of evaluateTriggers(balanced(), ruleset, streamFor(seed, 7))) {
        expect(found).toMatchObject({ active: false, imbalance: 0, chance: 0, fired: false });
        expect(found.reason).toBeNull();
      }
    }
  });

  it("grows each trigger's chance with imbalance, smoothly and never past its max", () => {
    for (const trigger of ATTRITION_TRIGGERS) {
      expect(triggerChance(trigger, 2, ruleset)).toBeGreaterThan(
        triggerChance(trigger, 1, ruleset),
      );
      expect(triggerChance(trigger, 0.1, ruleset)).toBeLessThan(
        triggerChance(trigger, 0.2, ruleset),
      );
      for (const imbalance of [0.01, 1, 10, 1_000]) {
        expect(triggerChance(trigger, imbalance, ruleset)).toBeLessThanOrEqual(
          ruleset.attrition.triggers[trigger].maxChance,
        );
      }
    }
  });

  it("never fires on a date: the same imbalance fires in different years for different worlds", () => {
    const transition = balanced({
      transition: { gatewaySkill: "Farming", gatewayAdoption: 0.6 },
    });
    const firstYears = new Set<number>();
    for (let seed = 1; seed <= 100; seed++) {
      for (let year = 1; year <= 50; year++) {
        if (result(transition, "era_transition", seed, year).fired) {
          firstYears.add(year);
          break;
        }
      }
    }
    // Some worlds go through it in its second year, some in its tenth.
    expect(firstYears.has(2)).toBe(true);
    expect(firstYears.has(10)).toBe(true);
    expect(firstYears.size).toBeGreaterThan(5);
  });

  it("weighs an era transition by how synchronised the gateway skill's adoption was", () => {
    const at = (gatewayAdoption: number) =>
      result(
        balanced({ transition: { gatewaySkill: "Farming", gatewayAdoption } }),
        "era_transition",
      );
    expect(at(0.9).chance).toBeGreaterThan(at(0.5).chance);
    expect(at(0.9).imbalance).toBeGreaterThan(at(0.5).imbalance);
  });

  it("raises the food trigger below a year of food in store, and for a surplus past the limit", () => {
    const food = (reserve: number, shortfall = 0) =>
      result(
        balanced({ food: { reserve, yearlyNeed: 100, shortfall } }),
        "food_shortage_or_surplus",
      );
    expect(food(150).active).toBe(false);
    expect(food(99).active).toBe(true);
    expect(food(40).imbalance).toBeGreaterThan(food(80).imbalance);
    // A year that actually went hungry weighs more than an empty store alone.
    expect(food(0, 30).imbalance).toBeGreaterThan(food(0).imbalance);
    // Surplus: past four years of eating.
    expect(food(400).active).toBe(false);
    expect(food(401).active).toBe(true);
    expect(food(800).imbalance).toBeGreaterThan(food(500).imbalance);
  });

  it("raises crowding and unrest only past their limits", () => {
    const crowded = (people: number) =>
      result(balanced({ regions: [{ name: "Homeland", people, capacity: 150 }] }), "density");
    expect(crowded(150).active).toBe(false);
    expect(crowded(180).active).toBe(true);
    const unrest = (stability: number) => result(balanced({ stability }), "low_stability");
    expect(unrest(50).active).toBe(false);
    expect(unrest(30).imbalance).toBeGreaterThan(unrest(45).imbalance);
  });

  it("explains a risk with its cause and level, never a date", () => {
    const reasons = [
      result(
        balanced({ transition: { gatewaySkill: "Farming", gatewayAdoption: 0.68 } }),
        "era_transition",
      ),
      result(
        balanced({ food: { reserve: 40, yearlyNeed: 100, shortfall: 0 } }),
        "food_shortage_or_surplus",
      ),
      result(balanced({ stability: 20 }), "low_stability"),
      result(balanced({ regions: [{ name: "Homeland", people: 300, capacity: 150 }] }), "density"),
      result(
        balanced({ skills: [{ name: "Hunting", share: 0.7, bandMin: 0.1, bandMax: 0.4 }] }),
        "skill_out_of_band",
      ),
    ];
    expect(reasons[0]!.reason).toMatch(
      /^Farming adoption at 68%, transition risk (low|elevated|high)$/,
    );
    for (const found of reasons) {
      expect(found.reason).toMatch(/risk (low|elevated|high)$/);
      expect(found.reason).not.toMatch(/\byear \d|\bin \d+ (years|days)|\d{4}-\d{2}|by year/i);
    }
  });
});

describe("attrition sizing and selection (part 36)", () => {
  const OTHERS = ATTRITION_TRIGGERS.filter((trigger) => trigger !== "era_transition");
  const IMBALANCES = [0.01, 0.5, 1, 3, 50, 10_000];

  it("keeps each trigger's expected toll in its range, by era", () => {
    for (const imbalance of IMBALANCES) {
      for (const era of [1, 2, 3, 4, 5]) {
        const toll = expectedToll("era_transition", imbalance, era, ruleset);
        expect(toll).toBeGreaterThanOrEqual(0.15);
        expect(toll).toBeLessThanOrEqual(0.4);
      }
      for (const era of [12, 13, 14, 15]) {
        const toll = expectedToll("era_transition", imbalance, era, ruleset);
        expect(toll).toBeGreaterThanOrEqual(0.3);
        expect(toll).toBeLessThanOrEqual(0.6);
      }
      for (const trigger of OTHERS) {
        const toll = expectedToll(trigger, imbalance, 1, ruleset);
        expect(toll).toBeGreaterThanOrEqual(0.05);
        expect(toll).toBeLessThanOrEqual(0.2);
      }
    }
    // The eras between move from one range to the other.
    expect(expectedToll("era_transition", 1, 8, ruleset)).toBeGreaterThan(
      expectedToll("era_transition", 1, 5, ruleset),
    );
  });

  it("takes more the further out of balance, for every trigger", () => {
    for (const trigger of ATTRITION_TRIGGERS) {
      const [a, b, c] = [0.5, 1, 2].map((imbalance) =>
        expectedToll(trigger, imbalance, 1, ruleset),
      );
      expect(a).toBeLessThan(b!);
      expect(b).toBeLessThan(c!);
    }
  });

  it("multiplies the expected toll by luck, always between 0.6 and 1.4", () => {
    for (let seed = 1; seed <= 10_000; seed++) {
      const size = sizeAttrition(
        [{ trigger: "low_stability", imbalance: 0.5 }],
        1,
        ruleset,
        rngFor(seed, 1, "attrition.attrition-luck"),
      );
      expect(size.luck).toBeGreaterThanOrEqual(0.6);
      expect(size.luck).toBeLessThanOrEqual(1.4);
      expect(size.finalToll).toBeCloseTo(size.expectedToll * size.luck, 12);
    }
  });

  it("adds triggers together up to 75%, and holds the toll there after luck too", () => {
    // Every other trigger costing exactly 30% or 15%, so the sums are exact.
    const flat = (toll: number): Ruleset => ({
      ...ruleset,
      attrition: { ...ruleset.attrition, otherTollMin: toll, otherTollMax: toll },
    });
    const three = sizeAttrition(
      OTHERS.slice(0, 3).map((trigger) => ({ trigger, imbalance: 1 })),
      1,
      flat(0.3),
      fixed(0.5),
    );
    expect(three.expectedToll).toBe(0.75);
    const two = sizeAttrition(
      OTHERS.slice(0, 2).map((trigger) => ({ trigger, imbalance: 1 })),
      1,
      flat(0.15),
      fixed(0.999999),
    );
    expect(two.expectedToll).toBeCloseTo(0.3, 12);
    // 30% with luck near 1.4 is about 42%: under the cap, so it stands.
    expect(two.finalToll).toBeCloseTo(0.3 * (0.6 + 0.8 * 0.999999), 9);
    // 60% with luck near 1.4 would be 84%: held to 75%.
    const heavy = sizeAttrition(
      OTHERS.slice(0, 2).map((trigger) => ({ trigger, imbalance: 1 })),
      1,
      flat(0.3),
      fixed(0.999999),
    );
    expect(heavy.expectedToll).toBeCloseTo(0.6, 12);
    expect(heavy.finalToll).toBe(0.75);
  });

  const person = (
    id: number,
    overrides: Partial<Parameters<typeof computeSurvivalScores>[0][number]> = {},
  ) => ({
    id,
    action: "work" as const,
    missedTurns: 0,
    regionId: 1,
    skillId: null,
    skillLevel: 0,
    resilience: 0,
    ...overrides,
  });

  it("gives nobody a chance of 0 or above 90%: not the best-protected rester, not seven missed turns", () => {
    const people = [
      person(1, { action: "rest", resilience: 1, skillLevel: 1 }),
      person(2, { missedTurns: 7 }),
      ...Array.from({ length: 98 }, (_, index) => person(index + 3)),
    ];
    for (const toll of [0.0001, 0.05, 0.2, 0.75]) {
      const scores = computeSurvivalScores(
        people,
        toll,
        "attrition",
        ruleset,
        rngFor(1, 1, "luck"),
      );
      for (const score of scores.scores) {
        expect(score.chance).toBeGreaterThan(0);
        expect(score.chance).toBeLessThanOrEqual(0.9);
      }
    }
  });

  it("lands near the toll without ever matching it exactly every time", () => {
    const people = Array.from({ length: 1000 }, (_, index) => person(index + 1));
    const counts: number[] = [];
    for (let run = 1; run <= 1000; run++) {
      const scores = computeSurvivalScores(
        people,
        0.2,
        "attrition",
        ruleset,
        rngFor(run, 1, "luck"),
      );
      counts.push(
        scores.scores.filter(
          (score) => rngFor(run, 1, `attrition-select.${score.id}`).next() < score.chance,
        ).length,
      );
    }
    expect(new Set(counts).size).toBeGreaterThan(1);
    const mean = counts.reduce((total, count) => total + count, 0) / counts.length;
    expect(mean).toBeGreaterThan(190);
    expect(mean).toBeLessThan(210);
  });
});

/** A year with `living` people, starving and in unrest, ready for the attrition step. */
function troubledYear(living: number, seed: number, year: number): YearState {
  return {
    world: {
      id: 1,
      year,
      era: 1,
      seed,
      knowledge: 0,
      stability: 5,
      lastCataclysmYear: null,
      outputMultiplier: 1,
      outputPenaltyUntilYear: null,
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
    characters: Array.from({ length: living }, (_, index) => ({
      id: index + 1,
      lineageId: index + 1,
      regionId: 1,
      bornYear: 1,
      gold: 0,
      missedTurns: 0,
      action: "work" as const,
      submitted: true,
      dilemmaAnswer: null,
      targetRegionId: null,
      targetProjectId: null,
      alive: true,
      causeOfDeath: null,
    })),
    queue: [],
    births: [],
    summary: { tally: { food: { shortfall: living / 2 } } },
  };
}

describe("the attrition step", () => {
  it("kills only through attrition, records the die-off, and publishes no chance or name", () => {
    let found: YearState | null = null;
    for (let year = 1; year <= 30 && !found; year++) {
      const state = troubledYear(200, 9, year);
      const after = attrition.run(state, stepContext(state.world, "attrition", ruleset));
      if (after.attrition) found = after;
    }
    expect(found).not.toBeNull();
    const after = found!;
    const record = after.attrition!;
    const dead = after.characters.filter((character) => !character.alive);
    expect(dead.length).toBe(record.factors.deaths);
    expect(dead.every((character) => character.causeOfDeath === "attrition")).toBe(true);
    expect(record.finalToll).toBeLessThanOrEqual(0.75);
    const summary = JSON.stringify(after.summary.attrition);
    expect(summary).not.toMatch(/chance|roll|characterId|lineage/);
    expect(after.summary.attrition).toMatchObject({
      fired: expect.any(Array),
      deaths: dead.length,
    });
  });

  it("does the same thing twice for the same world, year and seed", () => {
    const run = () => {
      const state = troubledYear(200, 4, 12);
      return attrition.run(state, stepContext(state.world, "attrition", ruleset));
    };
    expect(run()).toEqual(run());
  });
});

describe("attrition and cataclysm rules (part 41)", () => {
  it("caps all five triggers at full imbalance at 75%, even with the luckiest roll", () => {
    const all = ATTRITION_TRIGGERS.map((trigger) => ({ trigger, imbalance: 1_000_000 }));
    for (const era of [1, 8, 15]) {
      const typical = sizeAttrition(all, era, ruleset, fixed(0.5));
      expect(typical.expectedToll).toBe(0.75);
      expect(typical.finalToll).toBeLessThanOrEqual(0.75);
      // Luck of 1.4: the most it can be.
      const luckiest = sizeAttrition(all, era, ruleset, fixed(1));
      expect(luckiest.luck).toBe(1.4);
      expect(luckiest.finalToll).toBe(0.75);
    }
    // Just under and just over the cap.
    const flat = (toll: number): Ruleset => ({
      ...ruleset,
      attrition: { ...ruleset.attrition, otherTollMin: toll, otherTollMax: toll },
    });
    const pair = (toll: number) =>
      sizeAttrition(
        [
          { trigger: "density", imbalance: 1 },
          { trigger: "low_stability", imbalance: 1 },
        ],
        1,
        flat(toll),
        fixed(0.5),
      ).expectedToll;
    expect(pair(0.3745)).toBeCloseTo(0.749, 12);
    expect(pair(0.375)).toBe(0.75);
    expect(pair(0.3755)).toBe(0.75);
  });

  it("keeps 100,000 luck rolls between 0.6 and 1.4, reaching close to both", () => {
    let low = Infinity;
    let high = -Infinity;
    const stream = rngFor(77, 1, "attrition.attrition-luck");
    for (let roll = 0; roll < 100_000; roll++) {
      const { luck } = sizeAttrition([{ trigger: "density", imbalance: 1 }], 1, ruleset, {
        ...stream,
        next: stream.next,
      });
      low = Math.min(low, luck);
      high = Math.max(high, luck);
    }
    expect(low).toBeGreaterThanOrEqual(0.6);
    expect(high).toBeLessThanOrEqual(1.4);
    expect(low - 0.6).toBeLessThan(0.01);
    expect(1.4 - high).toBeLessThan(0.01);
    // The edges themselves: a roll of exactly 0, and just under 1.
    expect(sizeAttrition([], 1, ruleset, fixed(0)).luck).toBe(0.6);
    expect(sizeAttrition([], 1, ruleset, fixed(0.9999999999)).luck).toBeLessThan(1.4);
  });

  it("fires in many different years across 50 worlds of 100 years, never all in the same one", () => {
    const state = balanced({ stability: 30 });
    const fireYears: number[][] = [];
    for (let seed = 1; seed <= 50; seed++) {
      const years: number[] = [];
      for (let year = 1; year <= 100; year++) {
        if (result(state, "low_stability", seed, year).fired) years.push(year);
      }
      fireYears.push(years);
    }
    const all = new Set(fireYears.flat());
    expect(all.size).toBeGreaterThanOrEqual(2);
    for (const year of all) {
      expect(fireYears.every((years) => years.includes(year))).toBe(false);
    }
    // And in balance, nothing ever fires.
    for (let seed = 1; seed <= 50; seed++) {
      for (let year = 1; year <= 100; year++) {
        expect(
          evaluateTriggers(balanced(), ruleset, streamFor(seed, year)).some((r) => r.fired),
        ).toBe(false);
      }
    }
  });

  it("gives 10,000 random characters a death chance above 0 and no more than 90%", () => {
    const pick = rngFor(5, 5, "property");
    const actions = ["work", "explore", "build", "rest", "learn", "migrate"] as const;
    const people = Array.from({ length: 10_000 }, (_, index) => ({
      id: index + 1,
      action: actions[pick.int(0, actions.length - 1)]!,
      missedTurns: pick.int(0, 30),
      regionId: 1,
      skillId: pick.chance(0.5) ? "farming" : null,
      skillLevel: pick.next(),
      resilience: pick.next(),
    }));
    for (const toll of [0.05, 0.2, 0.75]) {
      for (const score of computeSurvivalScores(people, toll, "attrition", ruleset, pick, {
        protectiveSkills: ["farming"],
      }).scores) {
        expect(score.chance).toBeGreaterThan(0);
        expect(score.chance).toBeLessThanOrEqual(0.9);
      }
    }
    // Neglect sickness: from the first missed turn up to thirty, above 0 and at most 90%.
    for (let missed = 1; missed <= 30; missed++) {
      expect(sicknessChance(missed, ruleset)).toBeGreaterThan(0);
      expect(sicknessChance(missed, ruleset)).toBeLessThanOrEqual(0.9);
    }
    expect(sicknessChance(7, ruleset)).toBeGreaterThan(sicknessChance(6, ruleset));
  });

  it("strikes 0.8% of open days, never twice within 30 days, 70/25/5 by tier, tolls in range", () => {
    const DAYS = 200_000;
    let last: number | null = null;
    let open = 0;
    let strikes = 0;
    let previous: number | null = null;
    const tiers = { minor: 0, major: 0, extinction: 0 };
    for (let day = 1; day <= DAYS; day++) {
      const possible = last === null || day - last >= ruleset.cataclysm.lockoutDays;
      if (possible) open++;
      const struck = rollCataclysm({ year: day, lastCataclysmYear: last }, ruleset, (key) =>
        rngFor(2026, day, `cataclysm.${key}`),
      );
      if (!struck) continue;
      strikes++;
      tiers[struck.tier]++;
      if (previous !== null) expect(day - previous).toBeGreaterThanOrEqual(30);
      previous = day;
      last = day;
      const { tollMin, tollMax } = ruleset.cataclysm.tiers[struck.tier];
      expect(struck.toll).toBeGreaterThanOrEqual(tollMin);
      expect(struck.toll).toBeLessThanOrEqual(tollMax);
    }
    // The chance applies on every day a cataclysm is possible at all.
    expect(Math.abs(strikes / open - 0.008)).toBeLessThan(0.0015);
    expect(Math.abs(tiers.minor / strikes - 0.7)).toBeLessThan(0.02);
    expect(Math.abs(tiers.major / strikes - 0.25)).toBeLessThan(0.02);
    expect(Math.abs(tiers.extinction / strikes - 0.05)).toBeLessThan(0.02);
  });
});
