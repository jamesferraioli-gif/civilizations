import { describe, expect, it } from "vitest";
import {
  type CataclysmResult,
  RULESET_DEFAULTS,
  type Ruleset,
  STONE_AGE_CATACLYSMS,
  cataclysm,
  cataclysmPossible,
  livingCharacters,
  rngFor,
  rollCataclysm,
  stepContext,
  strike,
} from "./index";
import { crowd, world } from "./test-support";

const ruleset: Ruleset = RULESET_DEFAULTS;
/** A ruleset in which a cataclysm fires every year it is allowed to. */
const CERTAIN: Ruleset = { ...ruleset, cataclysm: { ...ruleset.cataclysm, dailyChance: 1 } };

const streams = (seed: number, year: number) => (key: string | number) =>
  rngFor(seed, year, `cataclysm.${key}`);
const roll = (seed: number, year: number, rules: Ruleset, last: number | null = null) =>
  rollCataclysm({ year, lastCataclysmYear: last }, rules, streams(seed, year));

const event = (overrides: Partial<CataclysmResult> = {}): CataclysmResult => ({
  tier: "major",
  type: STONE_AGE_CATACLYSMS[1]!,
  toll: 0.25,
  effectYears: 3,
  outputMultiplier: 0.65,
  ...overrides,
});

describe("the cataclysm roll", () => {
  it("fires on 0.75 to 0.85 percent of 1,000,000 daily rolls", () => {
    let fired = 0;
    const rolls = 1_000_000;
    for (let year = 1; year <= rolls; year++) {
      if (rngFor(11, year, "cataclysm.fire").chance(ruleset.cataclysm.dailyChance)) fired++;
    }
    expect(fired / rolls).toBeGreaterThan(0.0075);
    expect(fired / rolls).toBeLessThan(0.0085);
  }, 60_000);

  it("fires at that rate through the whole roll, when nothing locks it out", () => {
    let fired = 0;
    for (let year = 1; year <= 100_000; year++) if (roll(5, year, ruleset)) fired++;
    expect(fired / 100_000).toBeGreaterThan(0.007);
    expect(fired / 100_000).toBeLessThan(0.009);
  });

  describe("over 100,000 fired events", () => {
    const events: CataclysmResult[] = [];
    for (let year = 1; year <= 100_000; year++) events.push(roll(8, year, CERTAIN)!);
    const share = (tier: string) =>
      events.filter((entry) => entry.tier === tier).length / events.length;

    it("splits within one point of 70, 25 and 5 percent", () => {
      expect(Math.abs(share("minor") - 0.7)).toBeLessThan(0.01);
      expect(Math.abs(share("major") - 0.25)).toBeLessThan(0.01);
      expect(Math.abs(share("extinction") - 0.05)).toBeLessThan(0.01);
    });

    it("keeps every toll inside its tier's range, and uses the whole range", () => {
      const ranges = { minor: [0.05, 0.1], major: [0.15, 0.3], extinction: [0.4, 0.7] } as const;
      for (const tier of ["minor", "major", "extinction"] as const) {
        const tolls = events.filter((entry) => entry.tier === tier).map((entry) => entry.toll);
        const [low, high] = ranges[tier];
        expect(Math.min(...tolls)).toBeGreaterThanOrEqual(low);
        expect(Math.max(...tolls)).toBeLessThanOrEqual(high);
        expect(Math.min(...tolls)).toBeLessThan(low + (high - low) * 0.02);
        expect(Math.max(...tolls)).toBeGreaterThan(high - (high - low) * 0.02);
      }
    });

    it("gives effects of 1 year for minor, 2 to 4 for major and 5 or more for extinction-level", () => {
      const years = (tier: string) =>
        [
          ...new Set(
            events.filter((entry) => entry.tier === tier).map((entry) => entry.effectYears),
          ),
        ].sort((a, b) => a - b);
      expect(years("minor")).toEqual([1]);
      expect(years("major")).toEqual([2, 3, 4]);
      expect(years("extinction")).toEqual([5, 6, 7, 8]);
    });

    it("picks one of the six Stone Age events, and never a minor meteor", () => {
      const byType = new Map<string, Set<string>>();
      for (const entry of events) {
        if (!byType.has(entry.type.name)) byType.set(entry.type.name, new Set());
        byType.get(entry.type.name)!.add(entry.tier);
      }
      expect([...byType.keys()].sort()).toEqual([
        "Earthquake",
        "Great flood",
        "Ice age",
        "Megadrought",
        "Meteor impact",
        "Volcanic winter",
      ]);
      expect([...byType.get("Meteor impact")!].sort()).toEqual(["extinction", "major"]);
      expect(
        events.filter((e) => e.type.name === "Meteor impact" && e.tier === "minor"),
      ).toHaveLength(0);
      expect([...byType.get("Earthquake")!].sort()).toEqual(["extinction", "major", "minor"]);
    });

    it("does not tie a tier to a type: each event is as common in major as the others", () => {
      const major = events.filter((entry) => entry.tier === "major");
      for (const type of STONE_AGE_CATACLYSMS) {
        const part = major.filter((entry) => entry.type.id === type.id).length / major.length;
        expect(part).toBeGreaterThan(1 / 6 - 0.015);
        expect(part).toBeLessThan(1 / 6 + 0.015);
      }
    });
  });

  it("after one in year Y, none fires in Y+1 to Y+29, and one can in Y+30", () => {
    expect(cataclysmPossible(10, null, ruleset)).toBe(true);
    for (let year = 11; year <= 39; year++)
      expect(cataclysmPossible(year, 10, ruleset)).toBe(false);
    expect(cataclysmPossible(40, 10, ruleset)).toBe(true);

    let last: number | null = null;
    const struck: number[] = [];
    for (let year = 1; year <= 200; year++) {
      if (roll(2, year, CERTAIN, last)) {
        struck.push(year);
        last = year;
      }
    }
    expect(struck).toEqual([1, 31, 61, 91, 121, 151, 181]);
  });

  it("counts the lockout in game years from the ruleset", () => {
    const short = { ...CERTAIN, cataclysm: { ...CERTAIN.cataclysm, lockoutDays: 3 } };
    expect(roll(1, 12, short, 10)).toBeNull();
    expect(roll(1, 13, short, 10)).not.toBeNull();
  });

  it("draws the same numbers whether or not it fires, and inside or outside the lockout", () => {
    // The tier and type that would have struck are the same either way.
    const open = roll(4, 9, CERTAIN)!;
    const never = { ...ruleset, cataclysm: { ...ruleset.cataclysm, dailyChance: 0 } };
    expect(roll(4, 9, never)).toBeNull();
    expect(roll(4, 9, CERTAIN, 5)).toBeNull();
    expect(roll(4, 9, CERTAIN)).toEqual(open);
  });
});

describe("a cataclysm striking", () => {
  it("takes its dead through the survival selection, about the toll, at random", () => {
    const counts: number[] = [];
    for (let seed = 1; seed <= 200; seed++) {
      const before = world(crowd(400), { seed });
      const after = strike(before, event(), ruleset, streams(seed, 50));
      const dead = after.characters.filter((entry) => !entry.alive);
      expect(dead.every((entry) => entry.causeOfDeath === "great_flood")).toBe(true);
      counts.push(dead.length);
    }
    // 0.25 of 400 is 100. Each person has their own die, so it varies around that.
    const mean = counts.reduce((a, b) => a + b, 0) / counts.length;
    expect(mean).toBeGreaterThan(98);
    expect(mean).toBeLessThan(102);
    expect(Math.min(...counts)).toBeGreaterThan(65);
    expect(Math.max(...counts)).toBeLessThan(135);
  });

  it("records what happened, and reduces output for the years that follow", () => {
    const before = world(crowd(400));
    const after = strike(before, event(), ruleset, streams(6, 50));
    const deaths = 400 - livingCharacters(after).length;

    expect(after.cataclysm).toEqual({
      tier: "major",
      type: "great_flood",
      tollPct: 0.25,
      regionIds: [1],
      effectYears: 3,
    });
    // Struck in year 50: output is reduced in years 51, 52 and 53. A flood
    // brings half of the tier's loss of output: 1 - 0.35 / 2.
    expect(after.world).toMatchObject({ lastCataclysmYear: 50, outputPenaltyUntilYear: 53 });
    expect(after.world.outputMultiplier).toBeCloseTo(0.825, 10);
    expect(after.summary.cataclysm).toMatchObject({
      type: "great_flood",
      name: "Great flood",
      tier: "major",
      effectYears: 3,
      cause: "cataclysm",
      toll: 0.25,
      living: 400,
      expectedDeaths: 100,
      deaths,
    });
  });

  it("falls only on those attrition left", () => {
    const people = crowd(300);
    people[0] = { ...people[0]!, alive: false, causeOfDeath: "famine" };
    const after = strike(world(people), event({ toll: 0.7 }), ruleset, streams(3, 50));
    expect(after.characters[0]!.causeOfDeath).toBe("famine");
    expect((after.summary.cataclysm as { living: number }).living).toBe(299);
  });

  it("is less choosy than attrition: the rested are spared less often than their 0.6", () => {
    const people = crowd(300, (index) => ({ action: index % 2 ? "rest" : "work" }));
    let rested = 0;
    let worked = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const after = strike(
        world(people, { seed }),
        event({ toll: 0.3 }),
        ruleset,
        streams(seed, 50),
      );
      for (const entry of after.characters) {
        if (entry.alive) continue;
        if (entry.action === "rest") rested++;
        else worked++;
      }
    }
    // Attrition would give 0.6. A cataclysm, half indiscriminate on average, gives about 0.8.
    expect(rested / worked).toBeGreaterThan(0.72);
    expect(rested / worked).toBeLessThan(0.88);
  });

  it("is the same on a replay", () => {
    const run = () => strike(world(crowd(200)), event(), ruleset, streams(12, 50));
    expect(run()).toEqual(run());
  });
});

describe("as a step of the year", () => {
  const step = (state: ReturnType<typeof world>, rules: Ruleset) =>
    cataclysm.run(state, stepContext(state.world, cataclysm.name, rules));

  it("publishes nothing in a year without one", () => {
    const quiet = { ...ruleset, cataclysm: { ...ruleset.cataclysm, dailyChance: 0 } };
    const before = world(crowd(10));
    const after = step(before, quiet);
    expect(after.characters).toBe(before.characters);
    expect(after.regions).toBe(before.regions);
    expect(after.summary).toEqual({});
    expect(after.cataclysm).toBeUndefined();
    expect(after.world).toEqual({ ...before.world, warnedEvents: [] });
  });

  it("strikes when it fires, and not inside the lockout", () => {
    const struck = step(world(crowd(50)), CERTAIN);
    expect(struck.cataclysm).toBeTruthy();
    expect(struck.world.lastCataclysmYear).toBe(50);

    const locked = world(crowd(50), { lastCataclysmYear: 40 });
    const spared = step(locked, CERTAIN);
    expect(spared.cataclysm).toBeUndefined();
    expect(spared.characters).toBe(locked.characters);
    expect(spared.world.lastCataclysmYear).toBe(40);
  });
});
