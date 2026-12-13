import { describe, expect, it } from "vitest";
import { RULESET_DEFAULTS, type Ruleset, botTarget, botsToAdd } from "./index";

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
