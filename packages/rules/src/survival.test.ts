import { describe, expect, it } from "vitest";
import {
  RULESET_DEFAULTS,
  type Ruleset,
  type SurvivalInput,
  applyToll,
  computeSurvivalScores,
  livingCharacters,
  rngFor,
  selectDead,
  survivalInputs,
} from "./index";
import { crowd, person, world } from "./test-support";

const ruleset: Ruleset = RULESET_DEFAULTS;

const input = (id: number, overrides: Partial<SurvivalInput> = {}): SurvivalInput => ({
  id,
  action: "work",
  missedTurns: 0,
  regionId: 1,
  skillId: null,
  skillLevel: 0,
  resilience: 0,
  ...overrides,
});
const many = (count: number, overrides: (index: number) => Partial<SurvivalInput> = () => ({})) =>
  Array.from({ length: count }, (_, index) => input(index + 1, overrides(index)));

const luck = (seed = 1) => rngFor(seed, 1, "luck");
const score = (
  characters: SurvivalInput[],
  toll: number,
  cause: "attrition" | "cataclysm" = "attrition",
  options = {},
  rules: Ruleset = ruleset,
) => computeSurvivalScores(characters, toll, cause, rules, luck(), options);
const chanceOf = (scores: ReturnType<typeof score>, id: number) =>
  scores.scores.find((entry) => entry.id === id)!.chance;
const total = (scores: ReturnType<typeof score>) =>
  scores.scores.reduce((sum, entry) => sum + entry.chance, 0);

describe("survival scores", () => {
  it("gives everyone the toll when nobody differs", () => {
    for (const entry of score(many(50), 0.2).scores) expect(entry.chance).toBeCloseTo(0.2, 12);
  });

  it("adds up to the toll times the population, whatever the mix", () => {
    const people = many(200, (index) => ({
      action: index % 5 === 0 ? "rest" : index % 7 === 0 ? "explore" : "work",
      missedTurns: index % 11 === 0 ? 3 : index % 4 === 0 ? 1 : 0,
    }));
    for (const toll of [0.05, 0.2, 0.4, 0.7]) {
      expect(total(score(people, toll))).toBeCloseTo(toll * 200, 8);
    }
  });

  it("at toll 0.20: Rest is strictly lower than Work, Explore strictly higher, the rest equal", () => {
    const people = [
      input(1, { action: "work" }),
      input(2, { action: "rest" }),
      input(3, { action: "explore" }),
      input(4, { action: "build" }),
      input(5, { action: "learn" }),
      input(6, { action: "migrate" }),
      ...many(94).map((entry) => ({ ...entry, id: entry.id + 100 })),
    ];
    const scores = score(people, 0.2);
    const work = chanceOf(scores, 1);
    expect(chanceOf(scores, 2)).toBeLessThan(work);
    expect(chanceOf(scores, 3)).toBeGreaterThan(work);
    for (const id of [4, 5, 6]) expect(chanceOf(scores, id)).toBe(work);
    // By the ruleset's factors exactly.
    expect(chanceOf(scores, 2) / work).toBeCloseTo(0.6, 10);
    expect(chanceOf(scores, 3) / work).toBeCloseTo(1.15, 10);
  });

  it("makes a fully prepared character about half as likely to die as an unprepared worker", () => {
    const people = [
      input(1),
      input(2, { action: "rest", resilience: 1, skillLevel: 1, skillId: "storage" }),
      ...many(98).map((entry) => ({ ...entry, id: entry.id + 100 })),
    ];
    const scores = score(people, 0.1, "attrition", { protectiveSkills: ["storage"] });
    const ratio = chanceOf(scores, 2) / chanceOf(scores, 1);
    expect(ratio).toBeGreaterThan(0.45);
    expect(ratio).toBeLessThan(0.55);
    expect(ratio).toBeCloseTo(0.498, 10);
    // The breakdown shows where the protection came from.
    expect(scores.scores[1]!.protection).toEqual({
      resilience: 0.07,
      level: 0.05,
      relevance: 0.05,
      total: 0.17,
    });
  });

  it("doubles the chance for each missed turn, up to 128 times for seven", () => {
    const people = [
      input(1),
      input(2, { missedTurns: 1 }),
      input(3, { missedTurns: 3 }),
      input(4, { missedTurns: 7 }),
      ...many(9996).map((entry) => ({ ...entry, id: entry.id + 100 })),
    ];
    // A toll this small would put the base chance under the floor; the floor
    // has its own test, so it is off here.
    const noFloor = { ...ruleset, risk: { ...ruleset.risk, probabilityFloor: 0 } };
    const scores = score(people, 0.001, "attrition", {}, noFloor);
    const base = chanceOf(scores, 1);
    expect(chanceOf(scores, 2) / base).toBeCloseTo(2, 8);
    expect(chanceOf(scores, 3) / base).toBeCloseTo(8, 8);
    expect(chanceOf(scores, 4) / base).toBeCloseTo(128, 8);
    expect(scores.scores[3]!.missedTurnMultiplier).toBe(128);
  });

  it("caps a character at 128 times the risk at 0.90, whatever the toll", () => {
    for (const toll of [0.01, 0.05, 0.2, 0.5, 0.9, 1]) {
      const scores = score(
        [input(1, { missedTurns: 7 }), ...many(20).map((e) => ({ ...e, id: e.id + 10 }))],
        toll,
      );
      expect(chanceOf(scores, 1)).toBeLessThanOrEqual(0.9);
    }
  });

  it("finds no chance above 0.90 in 1,000 random inputs", () => {
    const random = rngFor(2026, 1, "inputs");
    const actions = ["work", "rest", "explore", "build", "learn", "migrate"] as const;
    for (let trial = 0; trial < 1000; trial++) {
      const people = many(random.int(1, 40), () => ({
        action: actions[random.int(0, 5)]!,
        missedTurns: random.int(0, 12),
        resilience: random.next(),
        skillLevel: random.next(),
      }));
      const cause = random.chance(0.5) ? "cataclysm" : "attrition";
      const scores = computeSurvivalScores(people, random.next(), cause, ruleset, luck(trial));
      for (const entry of scores.scores) {
        expect(entry.chance).toBeLessThanOrEqual(0.9);
        expect(entry.chance).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("shares what the cap takes among the rest, so the total stays at the toll", () => {
    const people = [input(1, { missedTurns: 12 }), ...many(9).map((e) => ({ ...e, id: e.id + 1 }))];
    const scores = score(people, 0.3);
    expect(scores.scores[0]).toMatchObject({ chance: 0.9, capped: true });
    for (let id = 2; id <= 10; id++) expect(chanceOf(scores, id)).toBeCloseTo(2.1 / 9, 10);
    expect(total(scores)).toBeCloseTo(3, 10);

    // Many neglected at once: still the toll, not fewer.
    const neglected = many(100, (index) => ({ missedTurns: index < 30 ? 9 : 0 }));
    expect(total(score(neglected, 0.5))).toBeCloseTo(50, 8);
  });

  it("scores a migrating character in the region they are moving to", () => {
    const state = world([
      person(1, { regionId: 1 }),
      person(2, { regionId: 1, action: "migrate", targetRegionId: 2 }),
      person(3, { regionId: 2 }),
    ]);
    const inputs = survivalInputs(state);
    expect(inputs.map((entry) => entry.regionId)).toEqual([1, 2, 2]);

    // Region 1 is crowded and twice as dangerous. Region 2 is not.
    const scores = score(inputs, 0.2, "attrition", { regionFactors: new Map([[1, 2]]) });
    expect(chanceOf(scores, 1)).toBeCloseTo(2 * chanceOf(scores, 3), 10);
    // The migrant has left the crowded region: scored with the newcomers' home.
    expect(chanceOf(scores, 2)).toBe(chanceOf(scores, 3));
    expect(scores.scores[1]!.regionFactor).toBe(1);
  });

  it("counts different skills as relevant for different causes", () => {
    const people = [
      input(1, { skillId: "storage" }),
      input(2, { skillId: "masonry" }),
      ...many(50).map((entry) => ({ ...entry, id: entry.id + 10 })),
    ];
    const famine = score(people, 0.2, "attrition", { protectiveSkills: ["storage"] });
    expect(famine.scores[0]!.protection.relevance).toBe(0.05);
    expect(famine.scores[1]!.protection.relevance).toBe(0);
    expect(chanceOf(famine, 1)).toBeLessThan(chanceOf(famine, 2));

    const quake = score(people, 0.2, "cataclysm", { protectiveSkills: ["masonry", "engineering"] });
    expect(quake.scores[0]!.protection.relevance).toBe(0);
    expect(quake.scores[1]!.protection.relevance).toBe(0.05);
    expect(chanceOf(quake, 2)).toBeLessThan(chanceOf(quake, 1));
  });

  it("weighs luck more in a cataclysm than in attrition", () => {
    expect(ruleset.cataclysm.indiscriminateShare).toBeGreaterThan(
      ruleset.survival.attritionLuckWeight,
    );

    const people = [input(1), input(2, { action: "rest" }), input(3, { missedTurns: 3 })];
    const spread = (cause: "attrition" | "cataclysm", seed: number) => {
      const scores = computeSurvivalScores(people, 0.1, cause, ruleset, luck(seed));
      return { ratio: chanceOf(scores, 3) / chanceOf(scores, 2), luck: scores.luckShare };
    };
    let cataclysmLuck = 0;
    for (let seed = 1; seed <= 500; seed++) {
      // Attrition with the starting numbers: personal risk in full, every time.
      expect(spread("attrition", seed)).toEqual({ ratio: expect.closeTo(8 / 0.6, 8), luck: 0 });
      const event = spread("cataclysm", seed);
      expect(event.ratio).toBeLessThanOrEqual(8 / 0.6 + 1e-9);
      expect(event.ratio).toBeGreaterThanOrEqual(1 - 1e-9);
      cataclysmLuck += event.luck;
    }
    // A cataclysm is half indiscriminate on average, more in some, less in others.
    expect(cataclysmLuck / 500).toBeGreaterThan(0.45);
    expect(cataclysmLuck / 500).toBeLessThan(0.55);
  });

  it("leaves nobody certain to die and nobody certain to survive", () => {
    const people = many(40, (index) => ({
      action: index % 2 ? "rest" : "work",
      missedTurns: index % 9,
    }));
    for (const toll of [0.01, 0.3, 0.7, 0.95, 1]) {
      for (const entry of score(people, toll).scores) {
        expect(entry.chance).toBeGreaterThan(0);
        expect(entry.chance).toBeLessThanOrEqual(0.9);
      }
    }
    expect(total(score(people, 0))).toBe(0);
    expect(score([], 0.5).scores).toEqual([]);
  });

  it("returns every factor and its weight for each character", () => {
    const [entry] = score([input(7, { action: "rest", missedTurns: 2 }), input(8)], 0.1).scores;
    expect(entry).toMatchObject({
      id: 7,
      actionFactor: 0.6,
      missedTurnMultiplier: 4,
      regionFactor: 1,
      protection: { resilience: 0, level: 0, relevance: 0, total: 0 },
      weight: 2.4,
      weightAfterLuck: 2.4,
      capped: false,
    });
    // 2.4 against 1, sharing 0.2 expected deaths.
    expect(entry!.chance).toBeCloseTo((0.2 * 2.4) / 3.4, 12);
  });
});

describe("selecting the dead", () => {
  const dice = (seed: number) => (id: number) => rngFor(seed, 1, `die.${id}`);

  it("returns identical dead and identical breakdowns for the same seed, world, year and inputs", () => {
    const people = many(300, (index) => ({
      missedTurns: index % 4,
      action: index % 3 ? "work" : "rest",
    }));
    const run = () => {
      const scores = computeSurvivalScores(people, 0.25, "cataclysm", ruleset, luck(9));
      return { scores, dead: selectDead(scores, dice(9)) };
    };
    const first = run();
    expect(run()).toEqual(first);
    expect(first.dead.length).toBeGreaterThan(40);
  });

  it("over 10,000 runs at toll 0.10: nobody always dies, nobody always survives, and deaths average the toll", () => {
    const people = many(40, (index) => ({
      action: index % 4 === 0 ? "rest" : index % 5 === 0 ? "explore" : "work",
      missedTurns: index % 8 === 0 ? 2 : 0,
    }));
    const scores = score(people, 0.1);
    for (const entry of scores.scores) {
      expect(entry.chance).toBeGreaterThan(0);
      expect(entry.chance).toBeLessThan(0.9);
    }

    const runs = 10_000;
    const deaths = new Map<number, number>(people.map((entry) => [entry.id, 0]));
    let totalDeaths = 0;
    for (let seed = 1; seed <= runs; seed++) {
      const dead = selectDead(scores, dice(seed));
      totalDeaths += dead.length;
      for (const id of dead) deaths.set(id, deaths.get(id)! + 1);
    }
    for (const count of deaths.values()) {
      expect(count).toBeGreaterThan(0);
      expect(count).toBeLessThan(runs);
    }
    // 0.10 x 40 = 4 a run, within 3 percent.
    const average = totalDeaths / runs;
    expect(average).toBeGreaterThan(4 * 0.97);
    expect(average).toBeLessThan(4 * 1.03);
  });

  it("lands near the toll without matching it", () => {
    const scores = score(many(200), 0.25);
    const counts = Array.from(
      { length: 400 },
      (_, seed) => selectDead(scores, dice(seed + 1)).length,
    );
    expect(new Set(counts).size).toBeGreaterThan(10);
    expect(Math.min(...counts)).toBeGreaterThan(25);
    expect(Math.max(...counts)).toBeLessThan(75);
  });

  it("gives each character their own die: removing someone changes nobody else's fate", () => {
    const everyone = many(100);
    const without = everyone.filter((entry) => entry.id !== 50);
    // Equal chances for all, so only the dice differ.
    const dead = (people: SurvivalInput[]) =>
      selectDead(computeSurvivalScores(people, 0.3, "attrition", ruleset, luck()), dice(4));
    expect(dead(without)).toEqual(dead(everyone).filter((id) => id !== 50));
  });

  it("uses the same path for five people as for five thousand", () => {
    const five = score(many(5), 0.3);
    const fiveThousand = score(many(5000), 0.3);
    expect(five.scores[0]!.chance).toBeCloseTo(0.3, 12);
    expect(fiveThousand.scores[0]!.chance).toBeCloseTo(0.3, 12);
    // No small-population rule: a toll of everyone, with no cap, takes all five.
    const uncapped = { ...ruleset, risk: { ...ruleset.risk, probabilityCap: 1 } };
    const all = computeSurvivalScores(many(5), 1, "cataclysm", uncapped, luck());
    expect(selectDead(all, dice(1))).toEqual([1, 2, 3, 4, 5]);
  });
});

describe("applying a toll to a world", () => {
  const apply = (seed: number, people = crowd(200)) =>
    applyToll(world(people), {
      toll: 0.25,
      cause: "attrition",
      causeOfDeath: "famine",
      ruleset,
      stream: (key) => rngFor(seed, 50, `famine.${key}`),
    });

  it("marks the dead with the cause, and leaves the already dead as they were", () => {
    const people = crowd(100);
    people[0] = { ...people[0]!, alive: false, causeOfDeath: "sickness" };
    const { state, record } = apply(3, people);
    expect(state.characters[0]!.causeOfDeath).toBe("sickness");
    const newlyDead = state.characters.filter((entry) => entry.causeOfDeath === "famine");
    expect(newlyDead).toHaveLength(record.deaths);
    expect(record.living).toBe(99);
    expect(livingCharacters(state)).toHaveLength(99 - record.deaths);
  });

  it("publishes the toll, the deaths and how each factor weighed, and names nobody", () => {
    const people = crowd(100, (index) => ({
      action: index < 50 ? "rest" : "work",
      missedTurns: index < 10 ? 1 : 0,
    }));
    const { record } = apply(5, people);
    expect(record).toMatchObject({
      cause: "attrition",
      toll: 0.25,
      living: 100,
      expectedDeaths: 25,
      luckShare: 0,
      cappedCount: 0,
      factors: {
        rest: 0.6,
        explore: 1.15,
        perMissedTurn: 2,
        chanceCap: 0.9,
        resilienceWeight: 0.07,
        levelWeight: 0.05,
        relevanceBonus: 0.05,
      },
    });
    // Half rested: the average action factor is 0.8.
    expect(record.averages.actionFactor).toBeCloseTo(0.8, 10);
    expect(record.averages.missedTurnMultiplier).toBeCloseTo(1.1, 10);
    expect(record.averages.chance).toBeCloseTo(0.25, 10);
    expect(JSON.stringify(record)).not.toMatch(/"id"|lineage/);
  });

  it("is the same on a replay, and different with another seed", () => {
    expect(apply(8)).toEqual(apply(8));
    expect(apply(8).state).not.toEqual(apply(9).state);
  });
});
