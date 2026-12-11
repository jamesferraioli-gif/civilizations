import { describe, expect, it } from "vitest";
import {
  RULESET_DEFAULTS,
  type Ruleset,
  type YearCharacter,
  type YearState,
  applyToll,
  cataclysm,
  cataclysmPossible,
  deathChances,
  livingCharacters,
  neglectSickness,
  rngFor,
  rollCataclysm,
  rollTier,
  sicknessChance,
  strike,
  survivalWeight,
} from "./index";

const ruleset: Ruleset = RULESET_DEFAULTS;

const person = (id: number, overrides: Partial<YearCharacter> = {}): YearCharacter => ({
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

const crowd = (count: number, overrides: (index: number) => Partial<YearCharacter> = () => ({})) =>
  Array.from({ length: count }, (_, index) => person(index + 1, overrides(index)));

const world = (characters: YearCharacter[], year = 50): YearState => ({
  world: { id: 1, year, era: 1, seed: 777, knowledge: 0, stability: 100, lastCataclysmYear: null },
  regions: [
    {
      id: 1,
      name: "Homeland",
      terrain: "river_valley",
      capacity: 150,
      discovered: true,
      foodReserve: 80,
    },
  ],
  characters,
  queue: [],
  births: [],
  summary: {},
});

const sum = (chances: Map<number, number>) => [...chances.values()].reduce((a, b) => a + b, 0);

describe("survival: a toll becomes personal chances", () => {
  it("gives everyone the toll when nobody differs", () => {
    const chances = deathChances(crowd(50), 0.2, ruleset);
    for (const chance of chances.values()) expect(chance).toBeCloseTo(0.2, 12);
  });

  it("adds up to the toll times the living, whatever the mix", () => {
    const people = crowd(200, (index) => ({
      action: index % 5 === 0 ? "rest" : index % 7 === 0 ? "explore" : "work",
      missedTurns: index % 11 === 0 ? 3 : index % 4 === 0 ? 1 : 0,
    }));
    for (const toll of [0.05, 0.2, 0.4, 0.7]) {
      expect(sum(deathChances(people, toll, ruleset))).toBeCloseTo(toll * 200, 8);
    }
  });

  it("halves the chance of someone who rested, and doubles it for each missed turn", () => {
    const people = [
      person(1),
      person(2, { action: "rest" }),
      person(3, { missedTurns: 1 }),
      person(4, { missedTurns: 3 }),
      person(5, { action: "explore" }),
      ...crowd(95).map((entry) => ({ ...entry, id: entry.id + 100 })),
    ];
    const chances = deathChances(people, 0.05, ruleset);
    const base = chances.get(1)!;
    expect(chances.get(2)! / base).toBeCloseTo(0.5, 10);
    expect(chances.get(3)! / base).toBeCloseTo(2, 10);
    expect(chances.get(4)! / base).toBeCloseTo(8, 10);
    expect(chances.get(5)! / base).toBeCloseTo(1.1, 10);
  });

  it("makes seven missed turns 128 times the normal risk, as the design says", () => {
    expect(survivalWeight(person(1, { missedTurns: 7 }), ruleset)).toBe(128);
    expect(survivalWeight(person(1), ruleset)).toBe(1);
    expect(survivalWeight(person(1, { action: "rest" }), ruleset)).toBe(0.5);
  });

  it("never gives anyone more than a 90% chance, and shares what the cap takes among the rest", () => {
    const people = [
      person(1, { missedTurns: 12 }),
      ...crowd(9).map((e) => ({ ...e, id: e.id + 1 })),
    ];
    const chances = deathChances(people, 0.3, ruleset);
    expect(chances.get(1)).toBe(0.9);
    // The other nine share the remaining 2.1 expected deaths equally.
    for (let id = 2; id <= 10; id++) expect(chances.get(id)!).toBeCloseTo(2.1 / 9, 10);
    expect(sum(chances)).toBeCloseTo(3, 10);
  });

  it("leaves nobody certain to die and nobody certain to survive", () => {
    const people = crowd(40, (index) => ({
      action: index % 2 ? "rest" : "work",
      missedTurns: index % 9,
    }));
    for (const toll of [0.01, 0.3, 0.7, 0.95, 1]) {
      for (const chance of deathChances(people, toll, ruleset).values()) {
        expect(chance).toBeGreaterThan(0);
        expect(chance).toBeLessThanOrEqual(0.9);
      }
    }
    // No toll, no risk.
    expect(sum(deathChances(people, 0, ruleset))).toBe(0);
    expect(deathChances([], 0.5, ruleset).size).toBe(0);
  });

  it("weighs personal risk less when a disaster is indiscriminate", () => {
    const people = [person(1), person(2, { action: "rest" }), person(3, { missedTurns: 2 })];
    const ratio = (share: number) => {
      const chances = deathChances(people, 0.1, ruleset, { indiscriminateShare: share });
      return chances.get(3)! / chances.get(2)!;
    };
    expect(ratio(0)).toBeCloseTo(8, 10);
    expect(ratio(0.5)).toBeLessThan(8);
    expect(ratio(0.5)).toBeGreaterThan(1);
    expect(ratio(1)).toBeCloseTo(1, 10);
    // The total is the toll either way.
    expect(sum(deathChances(people, 0.1, ruleset, { indiscriminateShare: 0.5 }))).toBeCloseTo(
      0.3,
      10,
    );
  });

  it("lands near the toll without matching it, over many worlds", () => {
    const counts: number[] = [];
    for (let seed = 1; seed <= 400; seed++) {
      const { record } = applyToll(world(crowd(200)), {
        toll: 0.25,
        cause: "famine",
        rng: rngFor(seed, 1, "famine"),
        ruleset,
      });
      counts.push(record.deaths);
    }
    const mean = counts.reduce((a, b) => a + b, 0) / counts.length;
    expect(mean).toBeGreaterThan(48.5);
    expect(mean).toBeLessThan(51.5);
    expect(new Set(counts).size).toBeGreaterThan(10);
    expect(Math.min(...counts)).toBeGreaterThan(25);
    expect(Math.max(...counts)).toBeLessThan(75);
  });

  it("kills the resting about half as often as the working", () => {
    const people = crowd(400, (index) => ({ action: index % 2 ? "rest" : "work" }));
    let rested = 0;
    let worked = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const { state } = applyToll(world(people), {
        toll: 0.2,
        cause: "famine",
        rng: rngFor(seed, 1, "famine"),
        ruleset,
      });
      for (const entry of state.characters) {
        if (entry.alive) continue;
        if (entry.action === "rest") rested++;
        else worked++;
      }
    }
    expect(rested / worked).toBeGreaterThan(0.45);
    expect(rested / worked).toBeLessThan(0.55);
  });

  it("records the toll, the expected and actual deaths and the factors, and names nobody", () => {
    const { state, record } = applyToll(world(crowd(100)), {
      toll: 0.3,
      cause: "famine",
      rng: rngFor(5, 1, "famine"),
      ruleset,
    });
    expect(record).toMatchObject({
      toll: 0.3,
      living: 100,
      expectedDeaths: 30,
      factors: {
        rest: 0.5,
        explore: 1.1,
        perMissedTurn: 2,
        chanceCap: 0.9,
        indiscriminateShare: 0,
      },
    });
    expect(record.deaths).toBe(100 - livingCharacters(state).length);
    expect(
      state.characters
        .filter((entry) => !entry.alive)
        .every((entry) => entry.causeOfDeath === "famine"),
    ).toBe(true);
    expect(JSON.stringify(record)).not.toMatch(/"id"|lineage/);
  });

  it("is the same on a replay", () => {
    const run = () =>
      applyToll(world(crowd(150, (index) => ({ missedTurns: index % 3 }))), {
        toll: 0.4,
        cause: "plague",
        rng: rngFor(9, 3, "plague"),
        ruleset,
      }).state;
    expect(run()).toEqual(run());
  });
});

describe("neglect sickness", () => {
  it("follows the design's numbers: 1% on the first miss, doubling, never above 90%", () => {
    expect(sicknessChance(0, ruleset)).toBe(0);
    expect(sicknessChance(1, ruleset)).toBeCloseTo(0.01, 12);
    expect(sicknessChance(2, ruleset)).toBeCloseTo(0.02, 12);
    expect(sicknessChance(4, ruleset)).toBeCloseTo(0.08, 12);
    // Seven missed turns in a row: a 64 percent chance of fatal sickness that year.
    expect(sicknessChance(7, ruleset)).toBeCloseTo(0.64, 12);
    expect(sicknessChance(8, ruleset)).toBe(0.9);
    expect(sicknessChance(40, ruleset)).toBe(0.9);
  });

  it("takes its numbers from the ruleset", () => {
    const harsher = {
      ...ruleset,
      risk: {
        ...ruleset.risk,
        sicknessBaseChance: 0.05,
        missedTurnMultiplier: 3,
        probabilityCap: 0.8,
      },
    };
    expect(sicknessChance(1, harsher)).toBeCloseTo(0.05, 12);
    expect(sicknessChance(3, harsher)).toBeCloseTo(0.45, 12);
    expect(sicknessChance(4, harsher)).toBe(0.8);
  });

  it("never touches a character who has missed no turns", () => {
    for (let seed = 1; seed <= 50; seed++) {
      const after = neglectSickness.run(world(crowd(100)), { ruleset, rng: rngFor(seed, 1, "s") });
      expect(livingCharacters(after)).toHaveLength(100);
      expect(after.summary.sickness).toEqual({ atRisk: 0, deaths: 0 });
    }
  });

  it("kills at about the stated rate, with the cause recorded as sickness", () => {
    let deaths = 0;
    const trials = 300;
    for (let seed = 1; seed <= trials; seed++) {
      const people = crowd(100, () => ({ missedTurns: 4, submitted: false }));
      const after = neglectSickness.run(world(people), { ruleset, rng: rngFor(seed, 1, "s") });
      const dead = after.characters.filter((entry) => !entry.alive);
      expect(dead.every((entry) => entry.causeOfDeath === "sickness")).toBe(true);
      deaths += dead.length;
    }
    // 8 percent of 100, on average.
    expect(deaths / trials).toBeGreaterThan(7.4);
    expect(deaths / trials).toBeLessThan(8.6);
  });

  it("never kills everyone for certain: even long neglect leaves a one-in-ten chance", () => {
    let survivors = 0;
    for (let seed = 1; seed <= 100; seed++) {
      const people = crowd(50, () => ({ missedTurns: 30 }));
      survivors += livingCharacters(
        neglectSickness.run(world(people), { ruleset, rng: rngFor(seed, 1, "s") }),
      ).length;
    }
    expect(survivors / 5000).toBeGreaterThan(0.07);
    expect(survivors / 5000).toBeLessThan(0.13);
  });

  it("leaves the already dead alone", () => {
    const people = [person(1, { alive: false, causeOfDeath: "famine", missedTurns: 9 })];
    const after = neglectSickness.run(world(people), { ruleset, rng: rngFor(1, 1, "s") });
    expect(after.characters[0]!.causeOfDeath).toBe("famine");
    expect(after.summary.sickness).toEqual({ atRisk: 0, deaths: 0 });
  });
});

describe("cataclysms", () => {
  const YEARS = 200_000;

  it("fires on about 0.8% of years when nothing blocks it", () => {
    let fired = 0;
    for (let year = 1; year <= YEARS; year++) {
      if (
        rollCataclysm({ year, lastCataclysmYear: null }, rngFor(11, year, "cataclysm"), ruleset)
      ) {
        fired++;
      }
    }
    expect(fired / YEARS).toBeGreaterThan(0.0072);
    expect(fired / YEARS).toBeLessThan(0.0088);
  });

  it("splits 70 / 25 / 5 between minor, major and extinction-level", () => {
    const counts = { minor: 0, major: 0, extinction: 0 };
    for (let index = 1; index <= YEARS; index++)
      counts[rollTier(rngFor(3, index, "tier"), ruleset)]++;
    expect(counts.minor / YEARS).toBeCloseTo(0.7, 2);
    expect(counts.major / YEARS).toBeCloseTo(0.25, 2);
    expect(counts.extinction / YEARS).toBeCloseTo(0.05, 2);
  });

  it("keeps each tier's toll inside its range", () => {
    const ranges = { minor: [0.05, 0.1], major: [0.15, 0.3], extinction: [0.4, 0.7] } as const;
    const seen = { minor: [1, 0], major: [1, 0], extinction: [1, 0] };
    const certain = { ...ruleset, cataclysm: { ...ruleset.cataclysm, dailyChance: 1 } };
    for (let year = 1; year <= 20_000; year++) {
      const roll = rollCataclysm({ year, lastCataclysmYear: null }, rngFor(5, year, "c"), certain)!;
      const [low, high] = ranges[roll.tier];
      expect(roll.toll).toBeGreaterThanOrEqual(low);
      expect(roll.toll).toBeLessThanOrEqual(high);
      seen[roll.tier] = [
        Math.min(seen[roll.tier][0]!, roll.toll),
        Math.max(seen[roll.tier][1]!, roll.toll),
      ];
    }
    // The whole range is used.
    expect(seen.minor[0]).toBeLessThan(0.052);
    expect(seen.minor[1]).toBeGreaterThan(0.098);
    expect(seen.extinction[1]).toBeGreaterThan(0.68);
  });

  it("picks among the six Stone Age events, and never a minor meteor", () => {
    const certain = { ...ruleset, cataclysm: { ...ruleset.cataclysm, dailyChance: 1 } };
    const seen = new Map<string, Set<string>>();
    for (let year = 1; year <= 20_000; year++) {
      const roll = rollCataclysm({ year, lastCataclysmYear: null }, rngFor(8, year, "c"), certain)!;
      if (!seen.has(roll.type.id)) seen.set(roll.type.id, new Set());
      seen.get(roll.type.id)!.add(roll.tier);
    }
    expect([...seen.keys()].sort()).toEqual([
      "earthquake",
      "great_flood",
      "ice_age",
      "megadrought",
      "meteor_impact",
      "volcanic_winter",
    ]);
    expect([...seen.get("meteor_impact")!].sort()).toEqual(["extinction", "major"]);
    expect([...seen.get("earthquake")!].sort()).toEqual(["extinction", "major", "minor"]);
  });

  it("cannot strike again for 30 years after one has", () => {
    expect(cataclysmPossible(10, null, ruleset)).toBe(true);
    expect(cataclysmPossible(11, 10, ruleset)).toBe(false);
    expect(cataclysmPossible(40, 10, ruleset)).toBe(false);
    expect(cataclysmPossible(41, 10, ruleset)).toBe(true);

    const certain = { ...ruleset, cataclysm: { ...ruleset.cataclysm, dailyChance: 1 } };
    let last: number | null = null;
    const struck: number[] = [];
    for (let year = 1; year <= 200; year++) {
      if (rollCataclysm({ year, lastCataclysmYear: last }, rngFor(2, year, "c"), certain)) {
        struck.push(year);
        last = year;
      }
    }
    expect(struck).toEqual([1, 32, 63, 94, 125, 156, 187]);
  });

  it("draws the same random numbers whether or not it fires", () => {
    const after = (chance: number) => {
      const rng = rngFor(4, 9, "c");
      rollCataclysm({ year: 9, lastCataclysmYear: null }, rng, {
        ...ruleset,
        cataclysm: { ...ruleset.cataclysm, dailyChance: chance },
      });
      return rng.next();
    };
    expect(after(0)).toBe(after(1));
  });

  it("takes about its toll, at random, and records what happened", () => {
    const flood = {
      tier: "major" as const,
      type: {
        id: "great_flood",
        name: "Great flood",
        damagesFood: true,
        tiers: ["major"] as const,
      },
      toll: 0.25,
    };
    const before = world(crowd(400));
    const after = strike(before, flood, rngFor(6, 50, "cataclysm"), ruleset);

    const dead = after.characters.filter((entry) => !entry.alive);
    expect(dead.length).toBeGreaterThan(70);
    expect(dead.length).toBeLessThan(130);
    expect(dead.every((entry) => entry.causeOfDeath === "great_flood")).toBe(true);
    // Stored food is lost with it, and the lockout starts.
    expect(after.regions[0]!.foodReserve).toBeCloseTo(60, 10);
    expect(after.world.lastCataclysmYear).toBe(50);
    expect(after.summary.cataclysm).toMatchObject({
      type: "great_flood",
      name: "Great flood",
      tier: "major",
      toll: 0.25,
      living: 400,
      expectedDeaths: 100,
      deaths: dead.length,
      factors: { indiscriminateShare: 0.5 },
    });
  });

  it("leaves stored food alone when the event does not damage food", () => {
    const quake = {
      tier: "minor" as const,
      type: { id: "earthquake", name: "Earthquake", damagesFood: false, tiers: ["minor"] as const },
      toll: 0.08,
    };
    expect(
      strike(world(crowd(50)), quake, rngFor(1, 1, "c"), ruleset).regions[0]!.foodReserve,
    ).toBe(80);
  });

  it("falls only on those attrition left, and is less choosy than attrition", () => {
    const people = crowd(300, (index) => ({ action: index % 2 ? "rest" : "work" }));
    people[0] = { ...people[0]!, alive: false, causeOfDeath: "famine" };
    const major = {
      tier: "major" as const,
      type: { id: "earthquake", name: "Earthquake", damagesFood: false, tiers: ["major"] as const },
      toll: 0.3,
    };

    let rested = 0;
    let worked = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const after = strike(world(people), major, rngFor(seed, 1, "c"), ruleset);
      expect(after.characters[0]!.causeOfDeath).toBe("famine");
      for (const entry of after.characters.slice(1)) {
        if (entry.alive) continue;
        if (entry.action === "rest") rested++;
        else worked++;
      }
    }
    // Attrition would give 0.5. A cataclysm, half indiscriminate, gives about 0.71.
    expect(rested / worked).toBeGreaterThan(0.64);
    expect(rested / worked).toBeLessThan(0.78);
  });

  it("publishes nothing in a year without one", () => {
    const quiet = { ...ruleset, cataclysm: { ...ruleset.cataclysm, dailyChance: 0 } };
    const before = world(crowd(10));
    const after = cataclysm.run(before, { ruleset: quiet, rng: rngFor(1, 1, "cataclysm") });
    expect(after).toBe(before);
    expect(after.summary).toEqual({});
  });
});
