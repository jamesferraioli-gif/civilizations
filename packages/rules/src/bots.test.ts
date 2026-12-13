import { describe, expect, it } from "vitest";
import {
  RULESET_DEFAULTS,
  type Ruleset,
  birthsAllowed,
  botTarget,
  botsToAdd,
  crowdingCapacity,
  initialPolitics,
  politicalEffects,
  populationCap,
  worldScale,
} from "./index";
import { crowd, world } from "./test-support";

const ruleset: Ruleset = RULESET_DEFAULTS;
const withBots = (bots: Partial<Ruleset["bots"]>): Ruleset => ({
  ...ruleset,
  bots: { ...ruleset.bots, ...bots },
});

describe("how many computer-run lineages a world should have", () => {
  it("has none with nobody playing: there is nobody to follow", () => {
    expect(botTarget(0, ruleset)).toBe(0);
  });

  it("fills a world with one human out to a hundred", () => {
    expect(botTarget(1, ruleset)).toBe(99);
    expect(botTarget(4, ruleset)).toBe(96);
  });

  it("adds twenty for each human once that is more", () => {
    expect(botTarget(5, ruleset)).toBe(100);
    expect(botTarget(10, ruleset)).toBe(200);
    expect(botTarget(100, ruleset)).toBe(2000);
    expect(botTarget(476, ruleset)).toBe(9520);
  });

  it("holds the total at ten thousand, so each new human replaces one", () => {
    expect(botTarget(477, ruleset)).toBe(10_000 - 477);
    expect(botTarget(478, ruleset)).toBe(10_000 - 478);
    expect(botTarget(5000, ruleset)).toBe(5000);
    expect(botTarget(9999, ruleset)).toBe(1);
  });

  it("has none once ten thousand people are playing, or more", () => {
    expect(botTarget(10_000, ruleset)).toBe(0);
    expect(botTarget(25_000, ruleset)).toBe(0);
  });

  it("never grows the total past the most, whatever the numbers", () => {
    for (let humans = 0; humans <= 12_000; humans += 37) {
      const bots = botTarget(humans, ruleset);
      expect(bots).toBeGreaterThanOrEqual(0);
      expect(Number.isInteger(bots)).toBe(true);
      if (humans <= 10_000) expect(humans + bots).toBeLessThanOrEqual(10_000);
    }
  });

  it("has none when switched off", () => {
    expect(botTarget(50, withBots({ enabled: false }))).toBe(0);
  });

  it("follows the ruleset's numbers", () => {
    const tuned = withBots({ perHuman: 3, minTotal: 10, maxTotal: 50 });
    expect(botTarget(1, tuned)).toBe(9);
    expect(botTarget(5, tuned)).toBe(15);
    expect(botTarget(20, tuned)).toBe(30);
  });
});

describe("how fast they arrive", () => {
  it("adds two a year to a very small world", () => {
    expect(botsToAdd(1, 0, ruleset)).toBe(2);
    expect(botsToAdd(5, 0, ruleset)).toBe(2);
    expect(botsToAdd(5, 10, ruleset)).toBe(2);
  });

  it("adds a tenth of everyone already in the game once that is more", () => {
    expect(botsToAdd(5, 25, ruleset)).toBe(3);
    expect(botsToAdd(5, 60, ruleset)).toBe(6);
    expect(botsToAdd(100, 400, ruleset)).toBe(50);
  });

  it("never adds more than are wanted, and none when there are enough or too many", () => {
    expect(botsToAdd(5, 99, ruleset)).toBe(1);
    expect(botsToAdd(5, 100, ruleset)).toBe(0);
    expect(botsToAdd(5, 140, ruleset)).toBe(0);
    expect(botsToAdd(0, 0, ruleset)).toBe(0);
    expect(botsToAdd(10_000, 0, ruleset)).toBe(0);
  });

  it("takes weeks, not a night, to fill a world of five out", () => {
    let bots = 0;
    let years = 0;
    const sizes: number[] = [];
    while (bots < botTarget(5, ruleset)) {
      bots += botsToAdd(5, bots, ruleset);
      sizes.push(5 + bots);
      years++;
    }
    expect(years).toBeGreaterThan(20);
    expect(years).toBeLessThan(45);
    // No year adds more than a tenth, beyond the first few of two.
    for (let index = 1; index < sizes.length; index++) {
      expect(sizes[index]! - sizes[index - 1]!).toBeLessThanOrEqual(
        Math.max(2, sizes[index - 1]! * 0.1),
      );
    }
  });

  it("can be made to arrive all at once", () => {
    expect(botsToAdd(5, 0, withBots({ yearlyGrowth: 100 }))).toBe(100);
  });
});

describe("a world sized for the people playing", () => {
  it("has the era's cap when it was not sized, or sized for fewer", () => {
    expect(populationCap(ruleset, 1)).toBe(1000);
    expect(populationCap(ruleset, 1, null)).toBe(1000);
    expect(populationCap(ruleset, 1, 800)).toBe(1000);
  });

  it("has room for everyone it was sized for, in any era", () => {
    expect(populationCap(ruleset, 1, 5000)).toBe(5000);
    expect(populationCap(ruleset, 1, 3_000_000)).toBe(3_000_000);
    const later: Ruleset = {
      ...ruleset,
      births: { ...ruleset.births, populationCapByEra: { "1": 1000, "2": 4000 } },
    };
    // Advancing never shrinks it, and a larger era cap still applies.
    expect(populationCap(later, 2, 5000)).toBe(5000);
    expect(populationCap(later, 2, 2000)).toBe(4000);
  });

  it("is that many times larger than an ordinary world, and never smaller", () => {
    expect(worldScale(ruleset)).toBe(1);
    expect(worldScale(ruleset, 400)).toBe(1);
    expect(worldScale(ruleset, 1000)).toBe(1);
    expect(worldScale(ruleset, 5000)).toBe(5);
    expect(worldScale(ruleset, 2_500_000)).toBe(2500);
  });

  it("lets births run up to the larger cap, at the same pace", () => {
    const born = (living: number, sizedFor: number | null) =>
      birthsAllowed(
        {
          living,
          cap: populationCap(ruleset, 1, sizedFor),
          queueLength: 1_000_000,
          peakLiving: living,
        },
        ruleset,
      );
    // Full at the ordinary size; still growing by a quarter in a world sized for more.
    expect(born(1000, null)).toBe(0);
    expect(born(1000, 5000)).toBe(250);
    expect(born(4900, 5000)).toBe(100);
    expect(born(5000, 5000)).toBe(0);
  });

  it("gives a tribal council the same room for its size: no extra strain in a large world", () => {
    const tribal = initialPolitics(1, 1);
    const recovery = (living: number, sizedFor: number | null) =>
      politicalEffects({ ...world(crowd(living), { politics: tribal, sizedFor }) }, ruleset)
        .recoveryFactor;
    // 150 is comfortable in an ordinary world; 750 is in one five times the size.
    expect(recovery(150, null)).toBe(recovery(750, 5000));
    expect(recovery(300, null)).toBeLessThan(recovery(150, null));
    expect(recovery(300, 5000)).toBe(recovery(150, null));
    expect(recovery(1500, 5000)).toBe(recovery(300, null));
  });

  it("counts crowding against the larger cap while there is nowhere else to go", () => {
    const state = world(crowd(10), { sizedFor: 5000 });
    expect(crowdingCapacity(state, state.regions[0]!, ruleset)).toBe(5000);
  });
});
