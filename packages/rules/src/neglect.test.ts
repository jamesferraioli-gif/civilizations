import { describe, expect, it } from "vitest";
import {
  RULESET_DEFAULTS,
  type Ruleset,
  livingCharacters,
  missedTurnMultiplier,
  neglectSickness,
  rngFor,
  rollNeglectSickness,
  sicknessChance,
  stepContext,
} from "./index";
import { crowd, person, world } from "./test-support";

const ruleset: Ruleset = RULESET_DEFAULTS;
const dice = (seed: number) => (id: number) => rngFor(seed, 1, `neglect.${id}`);

describe("the missed-turn multiplier", () => {
  it("doubles for each missed turn in a row: 1, 2, 4, 8, 16, 32, 64, 128", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((missed) => missedTurnMultiplier(missed, ruleset))).toEqual(
      [1, 2, 4, 8, 16, 32, 64, 128],
    );
  });

  it("is not capped itself: the cap is on the final chance", () => {
    expect(missedTurnMultiplier(10, ruleset)).toBe(1024);
    expect(missedTurnMultiplier(-3, ruleset)).toBe(1);
  });

  it("takes its base from the ruleset", () => {
    const tripling = { ...ruleset, risk: { ...ruleset.risk, missedTurnMultiplier: 3 } };
    expect([0, 1, 2, 3].map((missed) => missedTurnMultiplier(missed, tripling))).toEqual([
      1, 3, 9, 27,
    ]);
  });
});

describe("the sickness chance", () => {
  it("follows the doubling table from 0 to 10 missed turns, never above 0.90", () => {
    const expected = [0, 0.01, 0.02, 0.04, 0.08, 0.16, 0.32, 0.64, 0.9, 0.9, 0.9];
    expected.forEach((chance, missed) => {
      expect(sicknessChance(missed, ruleset), `${missed} missed`).toBeCloseTo(chance, 12);
    });
    for (let missed = 8; missed <= 60; missed++) {
      expect(sicknessChance(missed, ruleset)).toBe(0.9);
    }
  });

  it("matches the founder's example: seven missed turns is 128 times the risk and 64% sickness", () => {
    expect(missedTurnMultiplier(7, ruleset)).toBe(128);
    expect(sicknessChance(7, ruleset)).toBeCloseTo(0.64, 12);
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
});

describe("the sickness roll", () => {
  it("never selects a character with no missed turns, in 10,000 runs", () => {
    const people = [person(1), person(2, { action: "rest" }), person(3, { action: "explore" })];
    for (let seed = 1; seed <= 10_000; seed++) {
      expect(rollNeglectSickness(people, ruleset, dice(seed))).toEqual([]);
    }
  });

  it("takes about the stated share", () => {
    let deaths = 0;
    const trials = 300;
    const people = crowd(100, () => ({ missedTurns: 4, submitted: false }));
    for (let seed = 1; seed <= trials; seed++) {
      deaths += rollNeglectSickness(people, ruleset, dice(seed)).length;
    }
    // 8 percent of 100, on average.
    expect(deaths / trials).toBeGreaterThan(7.4);
    expect(deaths / trials).toBeLessThan(8.6);
  });

  it("never kills for certain: even long neglect leaves about one chance in ten", () => {
    let survivors = 0;
    const people = crowd(50, () => ({ missedTurns: 30 }));
    for (let seed = 1; seed <= 100; seed++) {
      survivors += 50 - rollNeglectSickness(people, ruleset, dice(seed)).length;
    }
    expect(survivors / 5000).toBeGreaterThan(0.07);
    expect(survivors / 5000).toBeLessThan(0.13);
  });

  it("gives the same dead on a replay with the same seed, world and year", () => {
    const people = crowd(400, (index) => ({ missedTurns: index % 7 }));
    const first = rollNeglectSickness(people, ruleset, dice(77));
    expect(rollNeglectSickness(people, ruleset, dice(77))).toEqual(first);
    expect(first.length).toBeGreaterThan(5);
    expect(rollNeglectSickness(people, ruleset, dice(78))).not.toEqual(first);
  });

  it("gives each character their own die, whoever else is in the world", () => {
    const people = crowd(200, () => ({ missedTurns: 5 }));
    const all = rollNeglectSickness(people, ruleset, dice(3));
    const fewer = rollNeglectSickness(people.slice(100), ruleset, dice(3));
    expect(fewer).toEqual(all.filter((id) => id > 100));
  });

  it("leaves the already dead alone", () => {
    const people = [person(1, { alive: false, causeOfDeath: "famine", missedTurns: 9 })];
    expect(rollNeglectSickness(people, ruleset, dice(1))).toEqual([]);
  });
});

describe("as a step of the year", () => {
  const step = (state: ReturnType<typeof world>, rules: Ruleset = ruleset) =>
    neglectSickness.run(state, stepContext(state.world, neglectSickness.name, rules));

  it("records the dead with the cause sickness, and how many were at risk", () => {
    const always = { ...ruleset, risk: { ...ruleset.risk, sicknessBaseChance: 0.9 } };
    let seen = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const state = world(
        [...crowd(5), ...crowd(5, () => ({ missedTurns: 1, submitted: false }), 10)],
        { seed },
      );
      const after = step(state, always);
      const dead = after.characters.filter((entry) => !entry.alive);
      expect(dead.every((entry) => entry.causeOfDeath === "sickness" && entry.id >= 10)).toBe(true);
      expect(after.summary.sickness).toEqual({ atRisk: 5, deaths: dead.length });
      seen += dead.length;
    }
    expect(seen).toBeGreaterThan(70);
  });

  it("touches nobody when nobody has missed a turn", () => {
    const state = world(crowd(100));
    const after = step(state);
    expect(livingCharacters(after)).toHaveLength(100);
    expect(after.summary.sickness).toEqual({ atRisk: 0, deaths: 0 });
  });
});
