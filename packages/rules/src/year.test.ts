import { describe, expect, it } from "vitest";
import {
  RULESET_DEFAULTS,
  YEAR_STEP_ORDER,
  type YearCharacter,
  type YearState,
  createStepRegistry,
  killCharacters,
  livingCharacters,
  registerStep,
  runYearSteps,
  withSummary,
} from "./index";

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

/** The starting ruleset, but with gold paid from the first era, so payment can be seen. */
const PAYING = {
  ...RULESET_DEFAULTS,
  gold: { ...RULESET_DEFAULTS.gold, survivorPay: 1, paidFromEra: 1 },
};

const state = (characters: YearCharacter[]): YearState => ({
  world: {
    id: 1,
    year: 5,
    era: 1,
    seed: 1234,
    knowledge: 0,
    stability: 100,
    lastCataclysmYear: null,
    outputMultiplier: 1,
    outputPenaltyUntilYear: null,
  },
  regions: [],
  characters,
  queue: [],
  births: [],
  summary: {},
});

describe("year steps", () => {
  it("has the fixed six-step order", () => {
    expect(YEAR_STEP_ORDER).toEqual([
      "tally",
      "births",
      "eraCheck",
      "attrition",
      "cataclysmAndWindfall",
      "goldAndPublish",
    ]);
  });

  it("runs handlers in step order, whatever order they were registered in", () => {
    const registry = createStepRegistry();
    const ran: string[] = [];
    const record = (name: string) => ({
      name,
      run: (current: YearState) => {
        ran.push(name);
        return current;
      },
    });
    registerStep(registry, "goldAndPublish", record("publish"));
    registerStep(registry, "cataclysmAndWindfall", record("cataclysm"));
    registerStep(registry, "cataclysmAndWindfall", record("windfall"));
    registerStep(registry, "attrition", record("attrition"));
    registerStep(registry, "eraCheck", record("era"));
    registerStep(registry, "births", record("births"));
    registerStep(registry, "tally", record("tally"));

    runYearSteps(state([character(1)]), registry, RULESET_DEFAULTS);
    expect(ran).toEqual([
      "tally",
      "births",
      "era",
      "attrition",
      "cataclysm",
      "windfall",
      "publish",
    ]);
  });

  it("refuses two handlers with the same name, since the name keys the random numbers", () => {
    const registry = createStepRegistry();
    const handler = { name: "famine", run: (current: YearState) => current };
    registerStep(registry, "attrition", handler);
    expect(() => registerStep(registry, "tally", handler)).toThrow(/already registered/);
    expect(() => registerStep(registry, "tally", { ...handler, name: "payGold" })).toThrow();
  });

  it("with no handlers registered, only pays gold to the living", () => {
    const before = state([character(1, { gold: 4 }), character(2, { alive: false, gold: 9 })]);
    const after = runYearSteps(before, createStepRegistry(), PAYING);
    // The living are paid. The gold of the dead is destroyed, and the ledger says so.
    expect(after.characters.map((entry) => entry.gold)).toEqual([5, 0]);
    expect(after.summary.gold).toEqual({
      paidCharacters: 1,
      perCharacter: 1,
      total: 1,
      byReason: { daily: 1 },
    });
    expect(after.goldEntries).toEqual([
      { characterId: 1, amount: 1, reason: "daily" },
      { characterId: 2, amount: -9, reason: "destroyed" },
    ]);
    // The input is not modified.
    expect(before.characters[0]!.gold).toBe(4);
  });

  it("pays nobody in the Stone Age, and nobody who rested", () => {
    const people = [character(1), character(2, { action: "rest" }), character(3, { alive: false })];
    // The starting ruleset pays from the second era.
    const stoneAge = runYearSteps(state(people), createStepRegistry(), RULESET_DEFAULTS);
    expect(stoneAge.characters.map((entry) => entry.gold)).toEqual([0, 0, 0]);
    expect(stoneAge.summary.gold).toMatchObject({ paidCharacters: 0, perCharacter: 0, total: 0 });
    expect(stoneAge.goldEntries).toEqual([]);

    const later = { ...state(people), world: { ...state(people).world, era: 2 } };
    const agricultural = runYearSteps(later, createStepRegistry(), RULESET_DEFAULTS);
    expect(agricultural.characters.map((entry) => entry.gold)).toEqual([1, 0, 0]);
    expect(agricultural.summary.gold).toMatchObject({
      paidCharacters: 1,
      perCharacter: 1,
      total: 1,
    });
  });

  it("takes the gold payment from the ruleset", () => {
    const ruleset = {
      ...RULESET_DEFAULTS,
      gold: { ...RULESET_DEFAULTS.gold, survivorPay: 3, paidFromEra: 1 },
    };
    const after = runYearSteps(state([character(1)]), createStepRegistry(), ruleset);
    expect(after.characters[0]!.gold).toBe(3);
  });

  it("applies a cataclysm only to those who survived attrition, and pays only the survivors", () => {
    const registry = createStepRegistry();
    const seenByCataclysm: number[] = [];
    registerStep(registry, "attrition", {
      name: "famine",
      run: (current) => killCharacters(current, [1, 2], "famine"),
    });
    registerStep(registry, "cataclysmAndWindfall", {
      name: "meteor",
      run: (current) => {
        seenByCataclysm.push(...livingCharacters(current).map((entry) => entry.id));
        // Tries to take everyone, including the two already dead.
        return killCharacters(current, [1, 2, 3], "meteor");
      },
    });

    const after = runYearSteps(
      state([character(1), character(2), character(3), character(4)]),
      registry,
      PAYING,
    );
    expect(seenByCataclysm).toEqual([3, 4]);
    expect(after.characters.map((entry) => entry.causeOfDeath)).toEqual([
      "famine",
      "famine",
      "meteor",
      null,
    ]);
    expect(after.characters.map((entry) => entry.gold)).toEqual([0, 0, 0, 1]);
  });

  it("gives each handler its own random numbers, the same every time the year is run", () => {
    const rolls: Record<string, number[]> = {};
    const roller = (name: string, count: number) => ({
      name,
      run: (current: YearState, { rng }: { rng: { next: () => number } }) => {
        rolls[name] = Array.from({ length: count }, () => rng.next());
        return withSummary(current, name, rolls[name]);
      },
    });

    const first = createStepRegistry();
    registerStep(first, "births", roller("births", 3));
    registerStep(first, "cataclysmAndWindfall", roller("cataclysm", 3));
    const a = runYearSteps(state([character(1)]), first, RULESET_DEFAULTS);
    const firstRolls = structuredClone(rolls);

    // Run again, with the cataclysm handler rolling far more: births is unaffected.
    const second = createStepRegistry();
    registerStep(second, "births", roller("births", 3));
    registerStep(second, "cataclysmAndWindfall", roller("cataclysm", 50));
    const b = runYearSteps(state([character(1)]), second, RULESET_DEFAULTS);

    expect(b.summary.births).toEqual(a.summary.births);
    expect(rolls.cataclysm!.slice(0, 3)).toEqual(firstRolls.cataclysm);
    expect(firstRolls.births).not.toEqual(firstRolls.cataclysm);
  });
});
