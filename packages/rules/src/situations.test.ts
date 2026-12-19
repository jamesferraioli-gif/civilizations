import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ANSWER_MAX,
  BODY_MAX,
  type DeckCard,
  type DilemmaEffect,
  ERA_TABLE,
  NO_CONDITION,
  RULESET_DEFAULTS,
  type Ruleset,
  SITUATION_DECK,
  SITUATION_KINDS,
  SITUATION_STEP,
  STRANGERS_AT_THE_BORDER,
  type SituationDef,
  TITLE_MAX,
  applyConditionEffects,
  deckCsv,
  combinedModifiers,
  computeSurvivalScores,
  conditionSummary,
  deployedRegistry,
  dilemma,
  drawSituation,
  livingCharacters,
  parseSituations,
  resolveDilemma,
  rngFor,
  runYearSteps,
  situationSchema,
  stepContext,
  survivalInputs,
  tallyYear,
} from "./index";
import { crowd, doing, world } from "./test-support";

const ruleset: Ruleset = RULESET_DEFAULTS;
const deck: DeckCard[] = SITUATION_DECK.map((card, index) => ({
  id: index + 1,
  era: card.era,
  kind: card.kind,
}));
const cardOf = (id: number) => SITUATION_DECK[id - 1]!;
const draw = (
  seed: number,
  year: number,
  era: number,
  recent: { id: number; kind: SituationDef["kind"] }[] = [],
) => drawSituation(ruleset, era, rngFor(seed, year, SITUATION_STEP), recent, deck);
const find = (key: string) => SITUATION_DECK.find((card) => card.key === key)!;

describe("the deck", () => {
  it("has at least four quiet years, four conditions and four dilemmas for each of the 15 eras", () => {
    expect(ERA_TABLE).toHaveLength(15);
    expect(SITUATION_DECK.length).toBeGreaterThanOrEqual(180);
    for (const era of ERA_TABLE) {
      for (const kind of SITUATION_KINDS) {
        const count = SITUATION_DECK.filter((c) => c.era === era.number && c.kind === kind).length;
        expect(count, `${era.name} ${kind}`).toBeGreaterThanOrEqual(4);
      }
    }
  });

  it("keeps every title to 60 characters, every body to 300, and no two titles alike in an era", () => {
    const seen = new Set<string>();
    for (const card of SITUATION_DECK) {
      expect(card.title.length, card.key).toBeLessThanOrEqual(TITLE_MAX);
      expect(card.body.length, card.key).toBeLessThanOrEqual(BODY_MAX);
      const title = `${card.era}|${card.title.toLowerCase()}`;
      expect(seen.has(title), card.key).toBe(false);
      seen.add(title);
    }
    expect(TITLE_MAX).toBe(60);
    expect(BODY_MAX).toBe(300);
  });

  it("gives every dilemma two answers, a common-good side, and a real trade: neither side is free of cost while the other only gains", () => {
    for (const card of SITUATION_DECK.filter((c) => c.kind === "dilemma")) {
      expect(card.answerA!.length, card.key).toBeLessThanOrEqual(ANSWER_MAX);
      expect(card.answerB!.length, card.key).toBeLessThanOrEqual(ANSWER_MAX);
      const effect = card.effect.dilemmaEffect!;
      expect(["a", "b"]).toContain(effect.commonGood);
      // Good for the world: more room, more food, more stability, less disease.
      const worth = (side: DilemmaEffect["a"]) => [
        side.popCapDelta ?? 0,
        side.foodDelta ?? 0,
        side.stabilityDelta ?? 0,
        -(side.plagueRiskDelta ?? 0),
      ];
      const a = worth(effect.a);
      const b = worth(effect.b);
      const aNeverWorse = a.every((value, index) => value >= b[index]!);
      const bNeverWorse = b.every((value, index) => value >= a[index]!);
      expect(aNeverWorse || bNeverWorse, `${card.key}: one answer is simply better`).toBe(false);
    }
  });

  it("does not always put the common good first", () => {
    const sides = SITUATION_DECK.filter((c) => c.kind === "dilemma").map(
      (c) => c.effect.dilemmaEffect!.commonGood,
    );
    expect(sides.filter((side) => side === "a").length).toBeGreaterThan(15);
    expect(sides.filter((side) => side === "b").length).toBeGreaterThan(15);
  });

  it("has the strangers at the border: welcoming raises the cap and the plague risk, turning away does neither", () => {
    const card = find(STRANGERS_AT_THE_BORDER);
    const effect = card.effect.dilemmaEffect!;
    expect(card.answerA).toBe("Welcome them");
    expect(effect.a.popCapDelta).toBeGreaterThan(0);
    expect(effect.a.plagueRiskDelta).toBeGreaterThan(0);
    expect(effect.b).toEqual({});
    expect(effect.commonGood).toBe("a");
  });

  it("has harsh winter, herd migration and clear skies, doing what the design says", () => {
    const winter = find("e1-harsh-winter").effect;
    expect(winter.foodMult).toBeLessThan(1);
    expect(winter.restRiskMult).toBeLessThan(1);
    expect(find("e1-herd-migration").effect.workMult).toBeGreaterThan(1);
    expect(find("e1-clear-skies").effect).toEqual({ exploreChanceMult: 2 });
  });

  it("gives each of Work, Explore and Rest a year to shine in every era, and a year when Work is poor", () => {
    for (const era of ERA_TABLE) {
      const effects = SITUATION_DECK.filter(
        (c) => c.era === era.number && c.kind === "condition",
      ).map((c) => c.effect);
      expect(
        effects.some((e) => (e.workMult ?? 1) > 1),
        `${era.name}: work`,
      ).toBe(true);
      expect(
        effects.some((e) => (e.exploreChanceMult ?? 1) > 1),
        `${era.name}: explore`,
      ).toBe(true);
      expect(
        effects.some(
          (e) => (e.restRiskMult ?? 1) < 1 || (e.foodMult ?? 1) < 1 || (e.workMult ?? 1) < 1,
        ),
        `${era.name}: a hard year`,
      ).toBe(true);
    }
  });

  it("refuses a card that is the wrong shape for its kind, or outside the ranges", () => {
    const base = find("e1-harsh-winter");
    const bad = (changes: Partial<SituationDef>) =>
      situationSchema.safeParse({ ...base, ...changes }).success;
    expect(bad({})).toBe(true);
    expect(bad({ effect: {} })).toBe(false); // a condition must change something
    expect(bad({ effect: { foodMult: 0.1 } })).toBe(false); // below the least multiplier
    expect(bad({ effect: { foodMult: 5 } })).toBe(false);
    expect(bad({ answerA: "Yes", answerB: "No" })).toBe(false); // only a dilemma has answers
    expect(bad({ kind: "quiet" })).toBe(false); // a quiet year changes nothing
    expect(bad({ kind: "dilemma" })).toBe(false);
    expect(bad({ title: "x".repeat(61) })).toBe(false);
    expect(bad({ body: "x".repeat(301) })).toBe(false);
    expect(bad({ effect: { foodMult: 0.8, unknown: 1 } as never })).toBe(false);
    expect(() => parseSituations([base, base])).toThrow(/share the key/);
    expect(() => parseSituations([base, { ...base, key: "e1-other" }])).toThrow(/share the title/);
  });
});

describe("drawing a situation", () => {
  it("draws quiet, condition and dilemma each between 31 and 36 percent of 30,000 times", () => {
    const counts = { quiet: 0, condition: 0, dilemma: 0 };
    const draws = 30_000;
    for (let year = 1; year <= draws; year++) counts[cardOf(draw(42, year, 3)!).kind]++;
    for (const kind of SITUATION_KINDS) {
      expect(counts[kind] / draws, kind).toBeGreaterThan(0.31);
      expect(counts[kind] / draws, kind).toBeLessThan(0.36);
    }
  });

  it("only ever draws a card of the world's own era, in all 15 eras", () => {
    for (const era of ERA_TABLE) {
      for (let year = 1; year <= 400; year++) {
        expect(cardOf(draw(7, year, era.number)!).era).toBe(era.number);
      }
    }
  });

  it("draws the same card for the same world and year, every time", () => {
    for (let year = 1; year <= 200; year++) {
      expect(draw(99, year, 5)).toBe(draw(99, year, 5));
    }
    // And a different world draws differently.
    const one = Array.from({ length: 50 }, (_, year) => draw(1, year + 1, 5));
    const two = Array.from({ length: 50 }, (_, year) => draw(2, year + 1, 5));
    expect(one).not.toEqual(two);
  });

  it("never draws the same card twice running for its kind, while the era has another", () => {
    const last: Partial<Record<SituationDef["kind"], number>> = {};
    const history: { id: number; kind: SituationDef["kind"] }[] = [];
    for (let year = 1; year <= 3000; year++) {
      const id = draw(5, year, 2, history)!;
      const kind = cardOf(id).kind;
      expect(id, `year ${year}`).not.toBe(last[kind]);
      last[kind] = id;
      history.unshift({ id, kind });
    }
  });

  it("draws the only card there is, when the era has one of that kind", () => {
    const one: DeckCard[] = [{ id: 1, era: 1, kind: "quiet" }];
    const all = {
      ...ruleset,
      situation: { ...ruleset.situation, weights: { quiet: 1, condition: 0, dilemma: 0 } },
    };
    for (let year = 1; year <= 20; year++) {
      expect(
        drawSituation(all, 1, rngFor(1, year, SITUATION_STEP), [{ id: 1, kind: "quiet" }], one),
      ).toBe(1);
    }
  });

  it("gives no card, and does not fail, when the era has no deck", () => {
    expect(drawSituation(ruleset, 4, rngFor(1, 1, SITUATION_STEP), [], [])).toBeNull();
    expect(drawSituation(ruleset, 99, rngFor(1, 1, SITUATION_STEP), [], deck)).toBeNull();
  });

  it("follows the ruleset's weights", () => {
    const never = {
      ...ruleset,
      situation: { ...ruleset.situation, weights: { quiet: 1, condition: 1, dilemma: 0 } },
    };
    for (let year = 1; year <= 500; year++) {
      const id = drawSituation(never, 3, rngFor(3, year, SITUATION_STEP), [], deck)!;
      expect(cardOf(id).kind).not.toBe("dilemma");
    }
  });
});

describe("what a condition does", () => {
  const tallyWith = (conditions: NonNullable<ReturnType<typeof world>["conditions"]>) => {
    const people = [...doing(60, "work"), ...doing(20, "explore", 61), ...doing(20, "rest", 81)];
    return tallyYear({ ...world(people), conditions }, ruleset, (key) => rngFor(3, 50, key));
  };

  it("multiplies the four numbers and nothing else", () => {
    expect(applyConditionEffects(null)).toEqual(NO_CONDITION);
    expect(applyConditionEffects({})).toEqual(NO_CONDITION);
    expect(applyConditionEffects({ foodMult: 0.75, restRiskMult: 0.7 })).toEqual({
      foodOutput: 0.75,
      workOutput: 1,
      exploreChance: 1,
      restRisk: 0.7,
    });
    expect(applyConditionEffects({ exploreChanceMult: 2 }).exploreChance).toBe(2);
    expect(applyConditionEffects({ workMult: 1.3 }).workOutput).toBe(1.3);
  });

  it("harsh winter: less food from the same people than in a quiet year", () => {
    const quiet = tallyWith({});
    const winter = tallyWith({ foodMultiplier: 0.75, restRiskMultiplier: 0.7 });
    expect(winter.food.produced).toBeCloseTo(quiet.food.produced * 0.75, 6);
    expect(winter.food.consumed).toBe(quiet.food.consumed);
  });

  it("harsh winter: those who rest have a lower chance of death in a die-off", () => {
    const people = crowd(200, (index) => ({ action: index % 2 ? "rest" : "work" }));
    const chanceOfRest = (restRiskMultiplier: number) => {
      const state = { ...world(people), conditions: { restRiskMultiplier } };
      const scores = computeSurvivalScores(
        survivalInputs(state, ruleset),
        0.2,
        "attrition",
        ruleset,
        rngFor(1, 1, "luck"),
        { restRiskMultiplier },
      );
      const resting = scores.scores.filter((_, index) => index % 2 === 1);
      return resting.reduce((sum, score) => sum + score.chance, 0) / resting.length;
    };
    expect(chanceOfRest(0.7)).toBeLessThan(chanceOfRest(1));
  });

  it("herd migration: Work brings in more, and only Work", () => {
    const quiet = tallyWith({});
    const herds = tallyWith({ workMultiplier: 1.3 });
    expect(herds.food.produced).toBeGreaterThan(quiet.food.produced);
    const restOnly = (conditions: object) =>
      tallyYear({ ...world(doing(50, "rest")), conditions }, ruleset, (key) => rngFor(3, 50, key));
    expect(restOnly({ workMultiplier: 1.3 }).food.produced).toBe(restOnly({}).food.produced);
  });

  it("clear skies: the chance of a discovery is exactly double", () => {
    const explorers = doing(4000, "explore");
    const found = (discoveryMultiplier: number) =>
      tallyYear({ ...world(explorers), conditions: { discoveryMultiplier } }, ruleset, (key) =>
        rngFor(3, 50, key),
      ).knowledge.discoveries;
    const base = ruleset.stoneAge.exploreDiscoveryChance;
    expect(found(1) / 4000).toBeGreaterThan(base * 0.8);
    expect(found(1) / 4000).toBeLessThan(base * 1.2);
    expect(found(2) / 4000).toBeGreaterThan(base * 2 * 0.85);
    expect(found(2) / 4000).toBeLessThan(base * 2 * 1.15);
    // Everyone who found something in an ordinary year also finds it under clear skies.
    expect(found(2)).toBeGreaterThan(found(1));
  });

  it("says what a condition does in plain words", () => {
    expect(conditionSummary({ foodMult: 0.75, restRiskMult: 0.7 })).toEqual([
      "All food grown is down 25%.",
      "Resting protects more than usual in a die-off: risk down 30%.",
    ]);
    expect(conditionSummary({ exploreChanceMult: 2 })).toEqual([
      "Exploring is twice as likely to find something.",
    ]);
    expect(conditionSummary({ workMult: 1.3 })).toEqual(["Work brings in more food: up 30%."]);
    expect(conditionSummary({ exploreChanceMult: 1.5 })).toEqual([
      "Exploring is 50% more likely to find something.",
    ]);
    expect(conditionSummary({})).toEqual([]);
    expect(conditionSummary(null)).toEqual([]);
  });
});

describe("resolving a dilemma", () => {
  const strangers = find(STRANGERS_AT_THE_BORDER).effect.dilemmaEffect!;
  const full = strangers.a;

  it("scales each side's effect by the share who chose it: 70 percent welcoming is 70 percent of the full effect", () => {
    const outcome = resolveDilemma(strangers, 70, 30, ruleset);
    expect(outcome.shares).toEqual({ a: 0.7, b: 0.3 });
    expect(outcome.effects.popCapDelta).toBeCloseTo(full.popCapDelta! * 0.7, 10);
    expect(outcome.effects.plagueRiskDelta).toBeCloseTo(full.plagueRiskDelta! * 0.7, 10);
    expect(outcome.carried).toBe("a");
    expect(outcome.commonGoodCarried).toBe(true);
  });

  it("does nothing at all when nobody welcomes them", () => {
    const outcome = resolveDilemma(strangers, 0, 100, ruleset);
    expect(outcome.effects).toEqual({
      popCapDelta: 0,
      plagueRiskDelta: 0,
      foodDelta: 0,
      stabilityDelta: 0,
    });
    expect(outcome.carried).toBe("b");
    expect(outcome.commonGoodCarried).toBe(false);
  });

  it.each([
    [100, 0, "a", true, 1],
    [51, 49, "a", true, 0.51],
    [50, 50, null, false, 0.5],
    [1, 2, "b", false, 1 / 3],
    [0, 0, null, false, 0],
  ] as const)("%i against %i: %s carries", (a, b, carried, good, shareA) => {
    const outcome = resolveDilemma(strangers, a, b, ruleset);
    expect(outcome.carried).toBe(carried);
    expect(outcome.commonGoodCarried).toBe(good);
    expect(outcome.shares.a).toBeCloseTo(shareA, 10);
    expect(outcome.counts).toEqual({ a, b });
  });

  it("adds both sides' effects, each by its own share", () => {
    const effect: DilemmaEffect = {
      commonGood: "b",
      years: 3,
      a: { foodDelta: 0.2, stabilityDelta: -6 },
      b: { foodDelta: -0.2, stabilityDelta: 6 },
    };
    const outcome = resolveDilemma(effect, 25, 75, ruleset);
    expect(outcome.effects.foodDelta).toBeCloseTo(0.2 * 0.25 - 0.2 * 0.75, 10);
    expect(outcome.effects.stabilityDelta).toBeCloseTo(-6 * 0.25 + 6 * 0.75, 10);
    expect(outcome.years).toBe(3);
    expect(resolveDilemma(strangers, 1, 0, ruleset).years).toBe(ruleset.dilemma.effectYears);
  });
});

describe("the dilemma step", () => {
  const card = find(STRANGERS_AT_THE_BORDER);
  const situation = {
    id: 1,
    key: card.key,
    kind: card.kind,
    dilemmaEffect: card.effect.dilemmaEffect,
  };
  const voters = (a: number, b: number, silent: number) =>
    crowd(a + b + silent, (index) => ({
      dilemmaAnswer: index < a ? "a" : index < a + b ? "b" : null,
    }));
  const run = (state: ReturnType<typeof world>) =>
    dilemma.run(state, stepContext(state.world, dilemma.name, ruleset));

  it("counts only answers given: a player who submitted nothing changes no share", () => {
    const quietOnes = run({ ...world(voters(70, 30, 0)), situation });
    const withSilent = run({ ...world(voters(70, 30, 400)), situation });
    const split = (state: ReturnType<typeof run>) =>
      state.summary.dilemma as { counts: object; shares: { a: number; b: number } };
    expect(split(withSilent).shares).toEqual(split(quietOnes).shares);
    expect(split(withSilent).counts).toEqual({ a: 70, b: 30 });
    expect(split(withSilent).shares.a + split(withSilent).shares.b).toBeCloseTo(1, 10);
  });

  it("does not count the dead", () => {
    const people = voters(10, 10, 0);
    people[0] = { ...people[0]!, alive: false, causeOfDeath: "old_age" };
    const after = run({ ...world(people), situation });
    expect((after.summary.dilemma as { counts: object }).counts).toEqual({ a: 9, b: 10 });
  });

  it("keeps the room and the risk as a lasting effect from next year, for as long as the ruleset says", () => {
    const after = run({ ...world(voters(70, 30, 0)), situation });
    expect(after.modifiers).toHaveLength(1);
    const modifier = after.modifiers![0]!;
    expect(modifier).toMatchObject({ source: "dilemma", type: card.key, fromYear: 50 });
    expect(modifier.endsYear).toBe(50 + ruleset.dilemma.effectYears);
    expect(modifier.values.populationCap).toBeCloseTo(1 + 0.1 * 0.7, 10);
    expect(modifier.values.plagueRisk).toBeCloseTo(0.4 * 0.7, 10);
    // Not this year; then every year to the last; then gone.
    const inYear = (year: number) =>
      combinedModifiers({ ...after, world: { ...after.world, year } }).populationCap;
    expect(inYear(50)).toBe(1);
    expect(inYear(51)).toBeCloseTo(1.07, 10);
    expect(inYear(50 + ruleset.dilemma.effectYears)).toBeCloseTo(1.07, 10);
    expect(inYear(51 + ruleset.dilemma.effectYears)).toBe(1);
  });

  it("leaves nothing behind when everyone turns them away", () => {
    const after = run({ ...world(voters(0, 50, 0)), situation });
    expect(after.modifiers ?? []).toHaveLength(0);
    expect(after.dilemma).toEqual({ commonGood: "a", carried: "b" });
  });

  it("changes food and stability at once, in proportion", () => {
    const seed = find("e2-seed-grain");
    const state = {
      ...world(voters(80, 20, 0), { stability: 50 }, [1000]),
      situation: {
        id: 2,
        key: seed.key,
        kind: seed.kind,
        dilemmaEffect: seed.effect.dilemmaEffect,
      },
    };
    const after = run(state);
    // Save the seed: -0.2 years of eating and +6; eat it: +0.2 and -6. 80 to 20.
    const net = -0.2 * 0.8 + 0.2 * 0.2;
    expect(after.regions[0]!.foodReserve).toBeCloseTo(
      1000 + net * 100 * ruleset.stoneAge.foodPerPerson,
      6,
    );
    expect(after.world.stability).toBeCloseTo(50 + 6 * 0.8 - 6 * 0.2, 10);
  });

  it("publishes counts and shares, and never who answered what", () => {
    const after = run({ ...world(voters(3, 2, 5)), situation });
    const published = JSON.stringify(after.summary);
    expect(after.summary.dilemma).toMatchObject({
      counts: { a: 3, b: 2 },
      shares: { a: 0.6, b: 0.4 },
      carried: "a",
      commonGood: "a",
      commonGoodCarried: true,
    });
    expect(published).not.toMatch(/characterId|lineageId|"id":\s*[2-9]/);
  });

  it("does nothing in a year that is not a dilemma", () => {
    const state = world(voters(5, 5, 0));
    expect(run(state)).toBe(state);
    const condition = {
      ...state,
      situation: { id: 9, key: "e1-harsh-winter", kind: "condition" as const },
    };
    expect(run(condition)).toBe(condition);
  });
});

describe("the common-good bonus", () => {
  const card = find(STRANGERS_AT_THE_BORDER);
  const year = (a: number, b: number) => {
    const people = crowd(a + b + 4, (index) => ({
      dilemmaAnswer: index < a ? "a" : index < a + b ? "b" : null,
      gold: 0,
    }));
    const state = {
      ...world(people, { era: 3, eraStartedYear: 1 }, [100_000]),
      situation: {
        id: 1,
        key: card.key,
        kind: card.kind,
        dilemmaEffect: card.effect.dilemmaEffect,
      },
    };
    const calm = {
      ...ruleset,
      cataclysm: { ...ruleset.cataclysm, dailyChance: 0 },
      windfall: { ...ruleset.windfall, dailyChance: 0 },
    };
    const after = runYearSteps(state, deployedRegistry(), calm);
    const bonus = (after.goldEntries ?? []).filter((entry) => entry.reason === "common_good");
    return { after, bonus, people };
  };

  it("pays exactly 1 extra gold to every living character who chose the common good, when it carries", () => {
    const { after, bonus } = year(12, 5);
    const alive = new Set(livingCharacters(after).map((character) => character.id));
    const chose = after.characters.filter((c) => c.dilemmaAnswer === "a" && alive.has(c.id));
    expect(bonus).toHaveLength(chose.length);
    expect(bonus.every((entry) => entry.amount === ruleset.gold.commonGoodPay)).toBe(true);
    expect(ruleset.gold.commonGoodPay).toBe(1);
    expect(new Set(bonus.map((entry) => entry.characterId))).toEqual(
      new Set(chose.map((c) => c.id)),
    );
  });

  it("pays nobody when the other side carries", () => {
    expect(year(5, 12).bonus).toHaveLength(0);
  });

  it("pays nobody on a tie: a tie is not carrying", () => {
    expect(year(8, 8).bonus).toHaveLength(0);
  });
});

describe("the review sheet", () => {
  const ROOT = join(import.meta.dirname, "../../..");

  it("is the deck itself: docs/situation-deck.csv matches the cards in the game, row for row", () => {
    const sheet = readFileSync(join(ROOT, "docs/situation-deck.csv"), "utf8");
    // Regenerate with: pnpm --filter @civ/rules deck:export
    expect(sheet).toBe(deckCsv(SITUATION_DECK));
    expect(sheet.trim().split("\n")).toHaveLength(SITUATION_DECK.length + 1);
  });

  it("records which answer is for the common good, for every dilemma", () => {
    const rows = deckCsv(SITUATION_DECK.filter((card) => card.kind === "dilemma"))
      .trim()
      .split("\n")
      .slice(1);
    expect(rows).toHaveLength(60);
    for (const row of rows) expect(row).toMatch(/,(A|B),/);
  });

  it("has a review log that lists every era as awaiting the founder", () => {
    const log = readFileSync(join(ROOT, "docs/situation-review-log.md"), "utf8");
    for (const era of ERA_TABLE) expect(log, era.name).toContain(era.name);
  });
});
