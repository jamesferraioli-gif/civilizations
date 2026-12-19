import { describe, expect, it } from "vitest";
import {
  RULESET_DEFAULTS,
  type Ruleset,
  RulesetValidationError,
  cataclysmTierShares,
  diffRulesets,
  fillMissingParameters,
  parseRuleset,
  parseStoredRuleset,
} from "./index";

/** A deep copy of the defaults that a test can change freely, including into invalid shapes. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tests build deliberately invalid rulesets
const draft = () => structuredClone(RULESET_DEFAULTS) as unknown as Record<string, any>;

/** The fields a rejected candidate was rejected for. */
function rejectedFields(candidate: unknown): string[] {
  try {
    parseRuleset(candidate);
  } catch (error) {
    if (error instanceof RulesetValidationError) return error.issues.map((issue) => issue.field);
    throw error;
  }
  return [];
}

describe("default ruleset", () => {
  it("is a valid ruleset", () => {
    expect(parseRuleset(RULESET_DEFAULTS)).toEqual(RULESET_DEFAULTS);
  });

  it("holds the founder's starting values", () => {
    const ruleset: Ruleset = RULESET_DEFAULTS;
    expect(ruleset.attrition.luckMin).toBe(0.6);
    expect(ruleset.attrition.luckMax).toBe(1.4);
    expect(ruleset.cataclysm.dailyChance).toBe(0.008);
    expect(ruleset.cataclysm.lockoutDays).toBe(30);
    expect(ruleset.windfall.dailyChance).toBe(0.015);
    expect(ruleset.risk.missedTurnMultiplier).toBe(2);
    expect(ruleset.risk.sicknessBaseChance).toBe(0.01);
    expect(ruleset.risk.probabilityCap).toBe(0.9);
    expect(ruleset.attrition.stackingCap).toBe(0.75);
    expect(ruleset.turn.defaultAction).toBe("work");
    expect(ruleset.births.yearlyRate).toBe(0.05);
    expect(ruleset.births.childhoodYears).toBe(3);
  });

  it("holds the die-off sizes from the design", () => {
    const { attrition, cataclysm } = RULESET_DEFAULTS;
    expect([attrition.transitionTollMin, attrition.transitionTollMax]).toEqual([0.15, 0.4]);
    expect([attrition.otherTollMin, attrition.otherTollMax]).toEqual([0.05, 0.2]);
    expect(cataclysm.tiers.minor).toMatchObject({
      share: 0.7,
      tollMin: 0.05,
      tollMax: 0.1,
      effectYearsMin: 1,
      effectYearsMax: 1,
    });
    expect(cataclysm.tiers.major).toMatchObject({
      share: 0.25,
      tollMin: 0.15,
      tollMax: 0.3,
      effectYearsMin: 2,
      effectYearsMax: 4,
    });
    expect(cataclysm.tiers.extinction).toMatchObject({
      tollMin: 0.4,
      tollMax: 0.7,
      effectYearsMin: 5,
    });
  });

  it("splits cataclysm tiers 70, 25 and 5 percent", () => {
    const shares = cataclysmTierShares(RULESET_DEFAULTS);
    expect(shares.minor).toBe(0.7);
    expect(shares.major).toBe(0.25);
    expect(shares.extinction).toBeCloseTo(0.05, 10);
  });
});

describe("ruleset validation", () => {
  it("rejects a missing required field and names it", () => {
    const candidate = draft();
    delete candidate.cataclysm.dailyChance;
    expect(rejectedFields(candidate)).toEqual(["cataclysm.dailyChance"]);
  });

  it("rejects a missing group and names it", () => {
    const candidate = draft();
    delete candidate.windfall;
    expect(rejectedFields(candidate)).toEqual(["windfall"]);
  });

  it("rejects a negative value and names the field", () => {
    const candidate = draft();
    candidate.risk.missedTurnMultiplier = -2;
    expect(rejectedFields(candidate)).toEqual(["risk.missedTurnMultiplier"]);
    expect(() => parseRuleset(candidate)).toThrowError(/risk\.missedTurnMultiplier/);
  });

  it("rejects a chance written as a percentage instead of a fraction", () => {
    const candidate = draft();
    candidate.cataclysm.dailyChance = 0.8;
    expect(rejectedFields(candidate)).toEqual([]);
    candidate.cataclysm.dailyChance = 8;
    expect(rejectedFields(candidate)).toEqual(["cataclysm.dailyChance"]);
  });

  it("rejects an unknown parameter, so a typo cannot pass silently", () => {
    const candidate = draft();
    candidate.risk.missedTurnMultipler = 3;
    expect(rejectedFields(candidate)).toEqual(["risk.missedTurnMultipler"]);
  });

  it("rejects ranges that are the wrong way round", () => {
    const candidate = draft();
    candidate.attrition.luckMin = 1.5;
    candidate.cataclysm.tiers.minor.tollMin = 0.5;
    expect(rejectedFields(candidate).sort()).toEqual([
      "attrition.luckMax",
      "cataclysm.tiers.minor.tollMax",
    ]);
  });

  it("rejects tier shares that add up to more than the whole", () => {
    const candidate = draft();
    candidate.cataclysm.tiers.minor.share = 0.9;
    expect(rejectedFields(candidate)).toEqual(["cataclysm.tiers.major.share"]);
  });

  it("reports every problem at once", () => {
    const candidate = draft();
    delete candidate.births.yearlyRate;
    candidate.windfall.dailyChance = -1;
    candidate.cataclysm.lockoutDays = 2.5;
    expect(rejectedFields(candidate).sort()).toEqual([
      "births.yearlyRate",
      "cataclysm.lockoutDays",
      "windfall.dailyChance",
    ]);
  });

  it("rejects something that is not a ruleset at all", () => {
    expect(rejectedFields(null)).toEqual(["(ruleset)"]);
    expect(rejectedFields("ruleset")).toEqual(["(ruleset)"]);
  });
});

describe("diffRulesets", () => {
  it("is empty for identical rulesets", () => {
    expect(diffRulesets(RULESET_DEFAULTS, draft())).toEqual([]);
  });

  it("lists each changed field with its old and new value", () => {
    const changed = draft();
    changed.cataclysm.dailyChance = 0.004;
    changed.risk.missedTurnMultiplier = 3;
    expect(diffRulesets(RULESET_DEFAULTS, changed)).toEqual([
      { field: "cataclysm.dailyChance", from: 0.008, to: 0.004 },
      { field: "risk.missedTurnMultiplier", from: 2, to: 3 },
    ]);
  });

  it("shows a field that exists on one side only", () => {
    expect(diffRulesets({ a: { b: 1 } }, { a: { b: 1, c: 2 } })).toEqual([
      { field: "a.c", from: undefined, to: 2 },
    ]);
    expect(diffRulesets({}, { a: 1 })).toEqual([{ field: "a", from: undefined, to: 1 }]);
  });
});

describe("fillMissingParameters", () => {
  it("fills an empty placeholder with every default", () => {
    const { filled, added } = fillMissingParameters({}, RULESET_DEFAULTS);
    expect(filled).toEqual(RULESET_DEFAULTS);
    expect(added).toContain("cataclysm.dailyChance");
    expect(added).toHaveLength(diffRulesets({}, RULESET_DEFAULTS).length);
  });

  it("keeps every value already stored and adds only what is missing", () => {
    const stored = draft();
    stored.cataclysm.dailyChance = 0.004;
    delete stored.windfall;
    delete stored.risk.probabilityCap;

    const { filled, added } = fillMissingParameters(stored, RULESET_DEFAULTS);
    expect(added).toContain("risk.probabilityCap");
    expect(added).toContain("windfall.dailyChance");
    expect(added).toContain("windfall.goldenAge.years");
    // Nothing outside the two parts that were removed.
    expect(added.every((path) => /^(risk\.probabilityCap|windfall\.)/.test(path))).toBe(true);
    expect(parseRuleset(filled).cataclysm.dailyChance).toBe(0.004);
    expect(parseRuleset(filled).windfall.dailyChance).toBe(0.015);
  });

  it("changes nothing in a complete ruleset", () => {
    const { filled, added } = fillMissingParameters(draft(), RULESET_DEFAULTS);
    expect(added).toEqual([]);
    expect(filled).toEqual(RULESET_DEFAULTS);
  });
});

describe("reading a ruleset a newer release stored", () => {
  // During a deploy the old release reads what the new one has just published.
  const newer = () => {
    const stored = structuredClone(RULESET_DEFAULTS) as unknown as Record<string, unknown>;
    stored.weather = { stormChance: 0.1 };
    (stored.gold as Record<string, unknown>).interestRate = 0.02;
    return stored;
  };

  it("leaves out values it has never heard of, and reads the rest unchanged", () => {
    expect(parseStoredRuleset(newer())).toEqual(RULESET_DEFAULTS);
    expect(parseStoredRuleset(RULESET_DEFAULTS)).toEqual(RULESET_DEFAULTS);
  });

  it("does not change what was stored", () => {
    const stored = newer();
    parseStoredRuleset(stored);
    expect(stored.weather).toEqual({ stormChance: 0.1 });
  });

  it("still refuses a ruleset missing a value this release needs", () => {
    const stored = newer();
    delete (stored.gold as Record<string, unknown>).survivorPay;
    expect(() => parseStoredRuleset(stored)).toThrow(/gold\.survivorPay/);
  });

  it("still refuses a value of the wrong kind", () => {
    const stored = newer();
    (stored.gold as Record<string, unknown>).survivorPay = "lots";
    expect(() => parseStoredRuleset(stored)).toThrow(RulesetValidationError);
  });

  it("is only for reading: publishing still refuses an unknown name as a typo", () => {
    expect(() => parseRuleset(newer())).toThrow(/weather: is not a ruleset parameter/);
  });
});
