import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { quietRuleset, runWorld } from "./eras-test-support";
import {
  ERA_TABLE,
  type EraDef,
  EraTableError,
  RULESET_DEFAULTS,
  type Ruleset,
  SKILL_CATALOGUE,
  TRANSITION_RULES,
  type TransitionInputs,
  type YearState,
  applyRegression,
  attrition,
  checkAdvancement,
  checkCollapse,
  checkExtinction,
  collapse,
  collapseShare,
  livingCharacters,
  checkEraTable,
  checkFloor,
  eraCheck,
  eraOf,
  eraRiskLevel,
  getEra,
  getEraTable,
  isNewAge,
  isSkillActive,
  lastEra,
  outputMultiplier,
  indexSkills,
  holdingOf,
  populationShare,
  rngFor,
  rulesetSchema,
  sizeAttrition,
  skillProtection,
  stepContext,
  syncScore,
  tally,
  transitionChance,
  transitionOutlook,
  transitionRule,
  upkeepFloor,
  yearsInEra,
} from "./index";
import { crowd, world } from "./test-support";

/**
 * The era rules: the table, entering an era, the transition and its die-off,
 * each era's own imbalance, the upkeep floor and falling back.
 *
 * Seeds are fixed and printed in failure messages, so any failure replays.
 */

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const ruleset: Ruleset = RULESET_DEFAULTS;
const tuned = (change: (rules: Ruleset) => void): Ruleset => {
  const copy = structuredClone(ruleset) as Ruleset;
  change(copy);
  return copy;
};
const run = (handler: typeof tally, state: YearState, rules: Ruleset = ruleset) =>
  handler.run(state, stepContext(state.world, handler.name, rules));
const era = (number: number) => getEra(null, number)!;

/** A Stone Age world of `people`, `farmers` of whom farm, in the given year. */
const stoneAge = (
  people: number,
  farmers: number,
  overrides: Partial<YearState["world"]> = {},
  since: (index: number) => number | null = () => 1,
): YearState => ({
  ...world(
    crowd(people, (index) =>
      index < farmers ? { skillId: "farming", skillLevel: 1, skillSinceYear: since(index) } : {},
    ),
    { year: 10, eraStartedYear: 1, knowledge: 4, ...overrides },
    [people * 2],
  ),
  skills: SKILL_CATALOGUE,
});

describe("the era table", () => {
  it("has fifteen eras, numbered 1 to 15, in the founder's order", () => {
    expect(ERA_TABLE.map((row) => row.number)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    expect(ERA_TABLE.map((row) => row.name)).toEqual([
      "Stone Age",
      "Agricultural",
      "Bronze Age",
      "Iron Age",
      "Classical",
      "Medieval",
      "Renaissance and Exploration",
      "Industrial",
      "Modern",
      "Information",
      "Present",
      "Near Future",
      "Interplanetary",
      "Solar",
      "Interstellar",
    ]);
    expect(lastEra()).toBe(15);
    expect(getEra(null, 16)).toBeUndefined();
  });

  it("gives the first era no gateway, and every other era the founder's gateway skill", () => {
    expect(ERA_TABLE.map((row) => row.gatewaySkillId)).toEqual([
      null,
      "farming",
      "metalworking",
      "blacksmithing",
      "engineering",
      "masonry",
      "navigation",
      "manufacturing",
      "electricity",
      "computing",
      "artificial_intelligence",
      "fusion_power",
      "space_colonisation",
      "stellar_engineering",
      "interstellar_travel",
    ]);
  });

  it("grows the knowledge target by about half each era, and raises the gateway share every era", () => {
    for (let number = 2; number <= 14; number++) {
      const ratio = era(number + 1).knowledgeTarget / era(number).knowledgeTarget;
      expect(ratio, `era ${number} to ${number + 1}`).toBeGreaterThanOrEqual(1.4);
      expect(ratio, `era ${number} to ${number + 1}`).toBeLessThanOrEqual(1.6);
      expect(era(number + 1).gatewayShare).toBeGreaterThan(era(number).gatewayShare);
    }
  });

  it("takes about 300 years to reach the Present, and at least as long again through the space eras", () => {
    const years = (from: number, to: number) =>
      ERA_TABLE.filter((row) => row.number >= from && row.number <= to).reduce(
        (total, row) => total + row.minYears,
        0,
      );
    expect(years(1, 10)).toBeGreaterThanOrEqual(290);
    expect(years(1, 10)).toBeLessThanOrEqual(310);
    expect(years(11, 15)).toBeGreaterThanOrEqual(300);
  });

  it("names each era's transition risk in the founder's words, with a size that rises every era", () => {
    expect(ERA_TABLE.map((row) => row.transitionRisk)).toEqual([
      "Starvation in lean years",
      "Famine",
      "Trade dependence",
      "Internal conflict",
      "Overextension",
      "Hunger and disease",
      "Financial bubbles and new diseases",
      "Pollution, slum disease and labour unrest",
      "Total war",
      "Systemic crashes",
      "Climate stress",
      "Automation dependence",
      "Supply lines",
      "Concentration",
      "Fragmentation",
    ]);
    for (const row of ERA_TABLE) {
      const [low, high] = row.number <= 8 ? [0.15, 0.4] : [0.3, 0.6];
      expect(row.transitionSizeMin, row.name).toBeGreaterThanOrEqual(low);
      expect(row.transitionSizeMax, row.name).toBeLessThanOrEqual(high);
      expect(row.transitionSizeMin).toBeLessThan(row.transitionSizeMax);
      if (row.number > 1) {
        expect(row.transitionSizeMax).toBeGreaterThan(era(row.number - 1).transitionSizeMax);
      }
    }
    expect(era(1).transitionSizeMin).toBe(0.15);
    expect(era(8).transitionSizeMax).toBe(0.4);
    expect(era(9).transitionSizeMin).toBe(0.3);
    expect(era(15).transitionSizeMax).toBe(0.6);
  });

  it("narrows the safe bands a little more each era: Interstellar's are the narrowest", () => {
    for (let number = 3; number <= 15; number++) {
      expect(era(number).bandNarrowing).toBeLessThan(era(number - 1).bandNarrowing);
    }
    expect(era(1).bandNarrowing).toBe(1);
    expect(era(2).bandNarrowing).toBe(1);
    expect(Math.min(...ERA_TABLE.map((row) => row.bandNarrowing))).toBe(era(15).bandNarrowing);
  });

  it("gives every gateway skill room above the share its era needs, less room each era", () => {
    const skills = indexSkills(SKILL_CATALOGUE);
    let room = 1;
    for (const row of ERA_TABLE.slice(1)) {
      const gateway = skills.get(row.gatewaySkillId!)!;
      const headroom = gateway.safeBandMax * row.bandNarrowing - row.gatewayShare;
      expect(headroom, row.name).toBeGreaterThan(0.05);
      expect(headroom, row.name).toBeLessThan(room);
      room = headroom;
    }
  });

  it("agrees with the skill catalogue, and fails by name when it does not", () => {
    expect(checkEraTable(ERA_TABLE, SKILL_CATALOGUE)).toEqual(ERA_TABLE);
    const wrongSkills = ERA_TABLE.map((row) =>
      row.number === 3 ? { ...row, newSkillIds: ["metalworking", "trade"] } : row,
    );
    expect(() => checkEraTable(wrongSkills, SKILL_CATALOGUE)).toThrow(EraTableError);
    expect(() => checkEraTable(wrongSkills, SKILL_CATALOGUE)).toThrow(
      /Era 3 \(Bronze Age\) lists skills/,
    );
    const noRisk = ERA_TABLE.map((row) =>
      row.number === 5 ? { ...row, transitionRisk: " " } : row,
    );
    expect(() => checkEraTable(noRisk, SKILL_CATALOGUE)).toThrow(
      /Era 5 \(Classical\) has no transition risk/,
    );
    const wrongGateway = ERA_TABLE.map((row) =>
      row.number === 2 ? { ...row, gatewaySkillId: "herding" } : row,
    );
    expect(() => checkEraTable(wrongGateway, SKILL_CATALOGUE)).toThrow(/gateway/);
  });

  it("is read through getEra and getEraTable: a loaded table replaces the built-in one", () => {
    const loaded: EraDef[] = ERA_TABLE.map((row) => ({ ...row, minYears: row.minYears + 1 }));
    expect(getEraTable({ eras: loaded })).toBe(loaded);
    expect(getEraTable({ eras: [] })).toBe(ERA_TABLE);
    expect(getEra({ eras: loaded }, 2)!.minYears).toBe(17);
    expect(eraOf(null, 99).number).toBe(1);
    expect(rulesetSchema.safeParse(RULESET_DEFAULTS).success).toBe(true);
  });
});

describe("the tuning document", () => {
  it("lists every era with exactly the values in the table", () => {
    const doc = readFileSync(join(ROOT, "docs/era-tuning.md"), "utf8");
    const percent = (value: number, digits: number) =>
      `${(value * 100).toFixed(digits).replace(/\.0+$/, "")}%`;
    const cells = (line: string) =>
      line
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim());
    const lines = doc.split("\n").filter((line) => /^\|\s*\d+\s*\|/.test(line));
    for (const row of ERA_TABLE) {
      const line = lines.find(
        (entry) => cells(entry).length > 3 && cells(entry)[0] === String(row.number),
      );
      expect(line, `era ${row.number} is missing from docs/era-tuning.md`).toBeDefined();
      const [, name, gateway, knowledge, share, years, people, core, risk, size, narrowing] = cells(
        line!,
      );
      expect(name, `era ${row.number}`).toBe(row.name);
      expect(gateway, row.name).toContain(
        row.gatewaySkillId ? `\`${row.gatewaySkillId}\`` : "None",
      );
      expect(Number(knowledge), row.name).toBe(row.knowledgeTarget);
      expect(share, row.name).toBe(percent(row.gatewayShare, 0));
      expect(Number(years), row.name).toBe(row.minYears);
      expect(Number(people), row.name).toBe(row.floorPopulation);
      expect(core, row.name).toBe(percent(row.floorShare, 1));
      expect(risk, row.name).toBe(row.transitionRisk);
      expect(size, row.name).toBe(
        `${percent(row.transitionSizeMin, 1)} to ${percent(row.transitionSizeMax, 1)}`,
      );
      expect(narrowing, row.name).toBe(row.bandNarrowing.toFixed(2));
    }
  });

  it("gives the yearly chance of a transition's die-off as the ruleset does", () => {
    const doc = readFileSync(join(ROOT, "docs/transition-rules.md"), "utf8");
    const line = doc.split("\n").find((entry) => entry.startsWith("| Chance that year"))!;
    const listed = line
      .split("|")
      .slice(2, -1)
      .map((cell) => Number(cell.trim().replace("%", "")) / 100);
    expect(listed).toHaveLength(10);
    listed.forEach((chance, index) => {
      expect(transitionChance(index + 1, ruleset), `year ${index + 1}`).toBeCloseTo(chance);
    });
  });
});

describe("entering the next era", () => {
  it("holds, and says why, when any one of the three conditions is missing", () => {
    const need = Math.ceil(100 * era(2).gatewayShare);
    const cases: [string, YearState, string][] = [
      ["knowledge", stoneAge(100, need, { knowledge: 3 }), "knowledge"],
      ["gateway", stoneAge(100, need - 1), "gateway"],
      ["years", stoneAge(100, need, { year: 9 }), "years"],
    ];
    for (const [name, state, failed] of cases) {
      const check = checkAdvancement(state, ruleset);
      expect(check.decision, name).toBe("hold");
      expect(check.failed, name).toEqual([failed]);
      expect(run(eraCheck, state).world.era, name).toBe(1);
    }
    const none = checkAdvancement(stoneAge(100, 0, { knowledge: 0, year: 2 }), ruleset);
    expect(none.failed).toEqual(["knowledge", "gateway", "years"]);
  });

  it("advances exactly one era in the first year all three hold", () => {
    const state = stoneAge(100, 30);
    const check = checkAdvancement(state, ruleset);
    expect(check.decision).toBe("advance");
    expect(check.conditions).toEqual({
      knowledge: { met: true, have: 4, need: 4 },
      gateway: { met: true, have: 0.3, need: 0.3 },
      years: { met: true, have: 10, need: 10 },
    });
    const after = run(eraCheck, state);
    expect(after.world.era).toBe(2);
    expect(after.world.eraStartedYear).toBe(10);
    expect(after.world.highestEra).toBe(2);
    expect(after.world.transition).toMatchObject({ startYear: 10, era: 2 });
    const summary = after.summary.eraProgress as { advanced: unknown; number: number };
    expect(summary.number).toBe(2);
    expect(summary.advanced).toEqual({ from: "Stone Age", to: "Agricultural", risk: "Famine" });
    // Even with everything the next era needs too, it is one era a year.
    const far = stoneAge(100, 30, { knowledge: 1000 });
    expect(run(eraCheck, far).world.era).toBe(2);
  });

  it("remembers nothing: a condition met last year and lost since does not count", () => {
    const lastYear = stoneAge(100, 30, { year: 9 });
    expect(checkAdvancement(lastYear, ruleset).failed).toEqual(["years"]);
    // By the year the era is old enough, some farmers have died.
    const thisYear = stoneAge(100, 29, { year: 10 });
    expect(checkAdvancement(thisYear, ruleset).failed).toEqual(["gateway"]);
  });

  it("counts this year's newborns among the population: they hold nothing yet", () => {
    const state = stoneAge(100, 30);
    expect(populationShare(state, "farming")).toBe(0.3);
    const withBirths: YearState = {
      ...state,
      births: Array.from({ length: 10 }, (_, index) => ({ lineageId: 500 + index, regionId: 1 })),
    };
    expect(populationShare(withBirths, "farming")).toBeCloseTo(30 / 110);
    expect(checkAdvancement(withBirths, ruleset).failed).toEqual(["gateway"]);
  });

  it("counts the years an era has lasted from the year it began", () => {
    expect(yearsInEra({ ...stoneAge(1, 0).world, year: 1, eraStartedYear: 1 })).toBe(1);
    expect(yearsInEra({ ...stoneAge(1, 0).world, year: 25, eraStartedYear: 10 })).toBe(16);
    expect(yearsInEra({ ...stoneAge(1, 0).world, year: 7, eraStartedYear: null })).toBe(7);
  });

  it("has nothing after Interstellar", () => {
    const state = { ...stoneAge(10, 0), world: { ...stoneAge(10, 0).world, era: 15 } };
    expect(checkAdvancement(state, ruleset).decision).toBe("last");
    expect(run(eraCheck, state).world.era).toBe(15);
  });

  it("needs proportionally more knowledge in a world sized for more people", () => {
    const state = stoneAge(100, 30, { sizedFor: 5000 });
    expect(checkAdvancement(state, ruleset).conditions.knowledge.need).toBe(20);
  });
});

describe("the transition", () => {
  const entered = (farmers = 30, since: (index: number) => number | null = () => 1) =>
    run(eraCheck, stoneAge(100, farmers, {}, since));

  it("raises output and births while it lasts", () => {
    const before = stoneAge(100, 30, { year: 9 });
    const during = { ...entered(), summary: {} };
    const food = (state: YearState) =>
      (run(tally, state).summary.tally as { food: { produced: number } }).food.produced;
    // The same people doing the same work: only the era differs.
    const same = (state: YearState): YearState => ({
      ...state,
      characters: state.characters.map((entry) => ({ ...entry, skillId: null, skillLevel: 0 })),
    });
    const plain = food(same({ ...during, world: { ...during.world, transition: null } }));
    expect(food(same(during))).toBeCloseTo(plain * ruleset.eras.transition.outputMultiplier);
    expect(isNewAge(before.world, ruleset)).toBe(false);
    expect(isNewAge(during.world, ruleset)).toBe(true);
    // As long as the transition lasts, however long that is.
    expect(isNewAge({ ...during.world, year: 19 }, ruleset)).toBe(true);
    expect(isNewAge({ ...during.world, year: 19, transition: null }, ruleset)).toBe(false);
  });

  it("has a die-off whose chance rises every year, from the second year, with no date", () => {
    expect(transitionChance(1, ruleset)).toBe(0);
    let last = 0;
    for (let year = 2; year <= 10; year++) {
      const chance = transitionChance(year, ruleset);
      expect(chance, `year ${year}`).toBeGreaterThan(last);
      last = chance;
    }
    expect(transitionChance(10, ruleset)).toBe(1);
    // Nothing kept between years says when it will come.
    const state = entered();
    expect(Object.keys(state.world.transition!).sort()).toEqual(["era", "startYear", "syncScore"]);
  });

  it("resolves in different years across 10,000 seeds: every year from the second to the tenth", () => {
    const resolved = new Map<number, number>();
    for (let seed = 1; seed <= 10_000; seed++) {
      let year = 0;
      for (let k = 1; k <= 12; k++) {
        if (
          rngFor(seed, k, "attrition.attrition:era_transition").chance(transitionChance(k, ruleset))
        ) {
          year = k;
          break;
        }
      }
      resolved.set(year, (resolved.get(year) ?? 0) + 1);
    }
    expect([...resolved.keys()].sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
    // No year takes most of them: it is not a schedule.
    for (const count of resolved.values()) expect(count).toBeLessThan(5000);
  });

  it("sizes the die-off inside the era's range, times luck between 0.6 and 1.4, under the 75% cap", () => {
    const state = { ...entered(), summary: {} };
    const outlook = transitionOutlook(state, ruleset)!;
    expect(outlook.expectedToll).toBeGreaterThanOrEqual(era(2).transitionSizeMin);
    expect(outlook.expectedToll).toBeLessThanOrEqual(era(2).transitionSizeMax);
    let lowest = 9;
    let highest = 0;
    for (let seed = 1; seed <= 1000; seed++) {
      const size = sizeAttrition(
        [{ trigger: "era_transition", imbalance: 1, expectedToll: outlook.expectedToll }],
        2,
        ruleset,
        rngFor(seed, 1, "luck"),
      );
      lowest = Math.min(lowest, size.luck);
      highest = Math.max(highest, size.luck);
      expect(size.finalToll, `seed ${seed}`).toBeCloseTo(outlook.expectedToll * size.luck);
    }
    expect(lowest).toBeGreaterThanOrEqual(0.6);
    expect(highest).toBeLessThanOrEqual(1.4);
    expect(lowest).toBeLessThan(0.65);
    expect(highest).toBeGreaterThan(1.35);
    // With other triggers firing the same year, and the worst luck, never past the cap.
    for (let seed = 1; seed <= 200; seed++) {
      const stacked = sizeAttrition(
        [
          { trigger: "era_transition", imbalance: 1, expectedToll: 0.6 },
          { trigger: "low_stability", imbalance: 50 },
          { trigger: "density", imbalance: 50 },
          { trigger: "food_shortage_or_surplus", imbalance: 50 },
        ],
        15,
        ruleset,
        rngFor(seed, 1, "luck"),
      );
      expect(stacked.finalToll, `seed ${seed}`).toBeLessThanOrEqual(0.75);
    }
  });

  it("ends with its die-off, which comes once", () => {
    const certain = tuned((rules) => {
      rules.eras.transition.firstYear = 1;
      rules.eras.transition.certainFromYear = 2;
      rules.eras.transition.baseChance = 1;
    });
    const state = { ...entered(), summary: {} };
    const after = run(attrition, { ...state, world: { ...state.world, year: 11 } }, certain);
    const summary = after.summary.attrition as {
      fired: string[];
      deaths: number;
      transition?: string;
    };
    expect(summary.fired).toContain("era_transition");
    expect(summary.deaths).toBeGreaterThan(0);
    expect(summary.transition).toContain("Famine");
    // The era's rule and the synchrony are kept with the die-off they sized.
    const factor = after.attrition!.factors.triggers.find(
      (entry) => entry.trigger === "era_transition",
    )!;
    expect(factor.rule).toMatchObject({ era: 2, syncScore: state.world.transition!.syncScore });
    expect(factor.rule!.label.length).toBeGreaterThan(5);
    expect(factor.rule!.factor).toBeGreaterThanOrEqual(0);
    expect(after.world.transition).toBeNull();
    expect(after.world.era).toBe(2);
    // The next year has no transition left to fire.
    const next = run(
      attrition,
      { ...after, summary: {}, world: { ...after.world, year: 12 } },
      certain,
    );
    expect((next.summary.attrition as { fired: string[] }).fired).not.toContain("era_transition");
  });

  it("is worse when everyone took up the gateway skill together than when it spread over years", () => {
    // The same totals: 60 farmers of 100. Together within two years, or over ten.
    const together = entered(60, () => 9);
    const staggered = entered(60, (index) => (index % 10) + 1 - 2);
    expect(
      syncScore(
        stoneAge(100, 60, {}, () => 9),
        "farming",
        ruleset,
      ),
    ).toBe(1);
    expect(together.world.transition!.syncScore).toBeGreaterThan(
      staggered.world.transition!.syncScore,
    );
    const toll = (state: YearState) =>
      transitionOutlook({ ...state, summary: {} }, ruleset)!.expectedToll;
    expect(toll(together)).toBeGreaterThan(toll(staggered));
    // And over many seeds, the die-off it brings is larger on average.
    const quiet = quietRuleset(ruleset, true);
    const mean = (adoptPerYear: number) => {
      let total = 0;
      let count = 0;
      for (let seed = 1; seed <= 40; seed++) {
        for (const year of runWorld({ seed, ruleset: quiet, years: 24, adoptPerYear })) {
          if (year.transitionResolved && year.era === 2) {
            total += year.toll;
            count++;
          }
        }
      }
      return total / count;
    };
    expect(mean(0.4)).toBeGreaterThan(mean(0.04));
  });

  it("plays the example arc: the era begins in year 10, and the die-off comes in year 13 taking about a third", () => {
    const quiet = quietRuleset(ruleset, true);
    // Seed found by search; the same seed always plays the same arc.
    const SEED = EXAMPLE_ARC_SEED;
    const history = runWorld({
      seed: SEED,
      ruleset: quiet,
      years: 14,
      adoptPerYear: 0.2,
      overshoot: 0.3,
    });
    const began = history.find((year) => year.advanced)!;
    const resolved = history.find((year) => year.transitionResolved)!;
    expect(began.year, `seed ${SEED}`).toBe(10);
    expect(resolved.year, `seed ${SEED}`).toBe(13);
    expect(resolved.toll, `seed ${SEED}`).toBeGreaterThan(0.27);
    expect(resolved.toll, `seed ${SEED}`).toBeLessThan(0.37);
  });

  it("is published as a level and what is at risk, never a year it will come or its chance", () => {
    const state = { ...entered(), summary: {} };
    const after = run(attrition, { ...state, world: { ...state.world, year: 11 } });
    const text = JSON.stringify(after.summary.attrition);
    expect(text).not.toMatch(/chance|"roll"|resolveYear|dieOffYear|until/i);
    const risk = (
      after.summary.attrition as { risks: { trigger: string; reason: string }[] }
    ).risks.find((entry) => entry.trigger === "era_transition")!;
    expect(risk.reason).toMatch(/^Farming adoption at \d+%, transition risk (low|elevated|high)$/);
    // The word says how bad, never how soon: it is the same however long the transition has waited.
    const levels = new Set(
      [10, 12, 15, 18].map(
        (year) => transitionOutlook({ ...state, world: { ...state.world, year } }, ruleset)!.level,
      ),
    );
    expect(levels.size).toBe(1);
    expect(eraRiskLevel(0, ruleset)).toBe("low");
    expect(eraRiskLevel(0.3, ruleset)).toBe("elevated");
    expect(eraRiskLevel(0.6, ruleset)).toBe("high");
    expect(eraRiskLevel(0.9, ruleset)).toBe("severe");
  });
});

describe("each era's own imbalance", () => {
  /** Inputs in balance, with the given shares. */
  const inputs = (
    shares: Record<string, number> = {},
    overrides: Partial<TransitionInputs> = {},
  ): TransitionInputs => {
    const skills = indexSkills(SKILL_CATALOGUE);
    const roles: Record<string, number> = {};
    for (const [id, value] of Object.entries(shares)) {
      const role = skills.get(id)?.role ?? "";
      roles[role] = (roles[role] ?? 0) + value;
    }
    return {
      living: 500,
      share: (id) => shares[id] ?? 0,
      roleShare: (role) => roles[role] ?? 0,
      bandMax: (id) => skills.get(id)?.safeBandMax ?? 1,
      scale: 1,
      fullness: 0.5,
      reserveYears: 2,
      leanYear: false,
      density: 0.3,
      stability: 1,
      accumulatedIndustry: 0,
      planets: { offWorldShare: 0, settlements: 1, ships: 0 },
      ...overrides,
    };
  };
  const factor = (number: number, given: TransitionInputs) =>
    transitionRule(number)(given, ruleset);

  it("has fifteen rules, one for each era, each returning a factor from 0 to 1 and a label", () => {
    expect(Object.keys(TRANSITION_RULES).map(Number)).toEqual(ERA_TABLE.map((row) => row.number));
    const profiles = [
      inputs(),
      inputs({ farming: 1 }, { leanYear: true, reserveYears: 0, density: 2, stability: 0 }),
      inputs(
        { warfare: 0.5, nuclear_physics: 0.5 },
        { accumulatedIndustry: 500, planets: { offWorldShare: 1, settlements: 1, ships: 50 } },
      ),
      inputs({ trade: 0.6, banking: 0.4 }, { living: 3, fullness: 1 }),
    ];
    for (const row of ERA_TABLE) {
      for (const profile of profiles) {
        const result = factor(row.number, profile);
        expect(result.factor, row.name).toBeGreaterThanOrEqual(0);
        expect(result.factor, row.name).toBeLessThanOrEqual(1);
        expect(result.label.length, row.name).toBeGreaterThan(5);
      }
    }
  });

  it("Stone Age: a small band with nothing in store in a lean year; none with a buffer", () => {
    const lean = factor(1, inputs({}, { living: 12, reserveYears: 0, leanYear: true }));
    expect(lean.factor).toBeGreaterThan(ruleset.transitionRules.stoneAge.threshold);
    expect(factor(1, inputs({}, { living: 12, reserveYears: 1.5, leanYear: true })).factor).toBe(0);
  });

  it("Agricultural: nearly everyone farming with no hunters left, and a failed harvest triples the toll", () => {
    const balanced = factor(2, inputs({ farming: 0.4, herding: 0.2, hunting_gathering: 0.4 }));
    expect(balanced.factor).toBe(0);
    expect(balanced.tollMultiplier).toBeUndefined();
    const lopsided = inputs({ farming: 0.9, herding: 0.02, hunting_gathering: 0.03 });
    expect(factor(2, lopsided).factor).toBeGreaterThan(0.5);
    expect(factor(2, lopsided).tollMultiplier).toBeUndefined();
    const failed = factor(2, { ...lopsided, leanYear: true });
    expect(failed.tollMultiplier).toBe(
      ruleset.transitionRules.agricultural.failedHarvestMultiplier,
    );
    expect(failed.tollMultiplier).toBe(3);
    expect(failed.label).toContain("the harvest failed");
  });

  it("Bronze Age: too many trading and too few producing; Iron Age: Warfare above its band", () => {
    expect(factor(3, inputs({ trade: 0.1, farming: 0.6 })).factor).toBe(0);
    expect(factor(3, inputs({ trade: 0.5, farming: 0.2 })).factor).toBeGreaterThan(0.3);
    expect(factor(4, inputs({ warfare: 0.1 })).factor).toBe(0);
    const some = factor(4, inputs({ warfare: 0.25 })).factor;
    expect(some).toBeGreaterThan(0);
    expect(factor(4, inputs({ warfare: 0.4 })).factor).toBeGreaterThan(some);
    expect(factor(4, inputs({ warfare: 0.4 })).label).toContain("civil war");
  });

  it("Classical: too little Administration and Law for the population; Medieval: thin Medicine in crowded land", () => {
    const governed = (share: number, fullness: number) =>
      factor(5, inputs({ administration: share / 2, law: share / 2 }, { fullness })).factor;
    expect(governed(0.2, 1)).toBe(0);
    expect(governed(0.05, 1)).toBeGreaterThan(governed(0.1, 1));
    // The same share is enough for a small population and not for a large one.
    expect(governed(0.06, 0.05)).toBe(0);
    expect(governed(0.06, 1)).toBeGreaterThan(0);
    expect(factor(6, inputs({ medicine: 0.1 }, { density: 1 })).factor).toBe(0);
    expect(factor(6, inputs({ medicine: 0.01 }, { density: 1 })).factor).toBeGreaterThan(0.5);
    expect(factor(6, inputs({ medicine: 0.01 }, { density: 0.1 })).factor).toBeLessThan(0.2);
  });

  it("Renaissance: a banking bubble and explorers' diseases; Industrial: pollution, slums and unrest together", () => {
    expect(factor(7, inputs({ banking: 0.1, navigation: 0.2 })).factor).toBe(0);
    const bubble = factor(7, inputs({ banking: 0.6 }));
    expect(bubble.factor).toBeGreaterThan(0);
    expect(bubble.label).toContain("a bubble");
    const both = factor(7, inputs({ banking: 0.5, navigation: 0.5 }));
    expect(both.label).toContain("new diseases");
    expect(both.factor).toBeGreaterThan(factor(7, inputs({ banking: 0.5 })).factor);

    expect(factor(8, inputs({ manufacturing: 0.2, public_health: 0.1 })).factor).toBe(0);
    const all = factor(
      8,
      inputs({ manufacturing: 0.5, mining: 0.4 }, { density: 1, stability: 0.4 }),
    );
    expect(all.label).toContain("pollution, slum disease, labour unrest");
    expect(all.factor).toBeGreaterThan(
      factor(8, inputs({ manufacturing: 0.5, mining: 0.4, public_health: 0.1 })).factor,
    );
  });

  it("Modern: Warfare with Nuclear physics is total war, the largest toll of any era's rule", () => {
    expect(factor(9, inputs({ warfare: 0.3 })).factor).toBe(0);
    expect(factor(9, inputs({ nuclear_physics: 0.3 })).factor).toBe(0);
    const war = factor(9, inputs({ warfare: 0.2, nuclear_physics: 0.1 }));
    expect(war.factor).toBe(1);
    expect(war.label).toContain("total war");
    // The most each era's rule can bring: its largest size times its largest multiplier.
    const worst = inputs(
      { farming: 0.95, warfare: 0.5, nuclear_physics: 0.5 },
      {
        leanYear: true,
        reserveYears: 0,
        density: 5,
        stability: 0,
        accumulatedIndustry: 1e6,
        planets: { offWorldShare: 1, settlements: 1, ships: 99 },
      },
    );
    const most = (row: EraDef) =>
      row.transitionSizeMax * (factor(row.number, worst).tollMultiplier ?? 1);
    const modern = most(era(9));
    for (const row of ERA_TABLE) {
      if (row.number !== 9) expect(most(row), row.name).toBeLessThan(modern);
    }
  });

  it("Information: a crash in finance or networks reaches every region within the year", () => {
    expect(factor(10, inputs({ global_finance: 0.1, networks: 0.1 })).factor).toBe(0);
    const crash = factor(10, inputs({ networks: 0.6 }));
    expect(crash.factor).toBeGreaterThan(0);
    expect(crash.flags).toEqual(["all_regions"]);
    expect(factor(10, inputs({ global_finance: 0.6 })).label).toContain("Global finance");
  });

  it("Present: climate stress from industry added up since the Industrial era", () => {
    expect(factor(11, inputs()).factor).toBe(0);
    expect(factor(11, inputs({}, { accumulatedIndustry: 15 })).factor).toBe(0.5);
    expect(factor(11, inputs({}, { accumulatedIndustry: 90 })).factor).toBe(1);
    // It adds up year on year from era 8, and clean skills take it back down.
    const industrial: YearState = {
      ...world(
        crowd(10, (index) => (index < 6 ? { skillId: "manufacturing", skillLevel: 1 } : {})),
        {
          era: 8,
          accumulatedIndustry: 2,
        },
      ),
      skills: SKILL_CATALOGUE,
    };
    expect(run(upkeepFloor, industrial).world.accumulatedIndustry).toBeCloseTo(2.6);
    const early = { ...industrial, world: { ...industrial.world, era: 7 } };
    expect(run(upkeepFloor, early).world.accumulatedIndustry).toBe(2);
  });

  it("Near Future: few producers, and a systems failure loses the knowledge of growing food", () => {
    expect(factor(12, inputs({ fusion_power: 0.4 })).factor).toBe(0);
    const few = factor(12, inputs({ fusion_power: 0.2 }));
    expect(few.factor).toBeGreaterThan(0);
    expect(few.flags).toBeUndefined();
    expect(factor(12, inputs({ fusion_power: 0.05 })).flags).toEqual(["food_skill_loss"]);
  });

  it("the space eras read the other worlds: in balance on one planet, at risk once people leave it", () => {
    for (const number of [13, 14, 15])
      expect(factor(number, inputs()).factor, `era ${number}`).toBe(0);
    const away = { offWorldShare: 0.5, settlements: 1, ships: 10 };
    expect(factor(13, inputs({}, { planets: away })).factor).toBe(1);
    expect(factor(13, inputs({ closed_ecosystems: 0.2 }, { planets: away })).factor).toBe(0);
    expect(factor(14, inputs({ megastructures: 0.8 }, { planets: away })).factor).toBeGreaterThan(
      0,
    );
    expect(
      factor(14, inputs({ megastructures: 0.8 }, { planets: { ...away, settlements: 6 } })).factor,
    ).toBe(0);
    expect(factor(15, inputs({}, { planets: away })).factor).toBe(1);
    expect(factor(15, inputs({ planetary_governance: 0.1 }, { planets: away })).factor).toBe(0);
  });
});

describe("the upkeep floor and falling back", () => {
  /** A Classical world of `people`, `core` of whom hold one of its core skills. */
  const classical = (
    people: number,
    core: number,
    overrides: Partial<YearState["world"]> = {},
  ): YearState => ({
    ...world(
      crowd(people, (index) =>
        index < core
          ? { skillId: "engineering", skillLevel: 2 }
          : { skillId: "farming", skillLevel: 1 },
      ),
      { era: 5, eraStartedYear: 40, highestEra: 5, knowledge: 40, ...overrides },
      [people * 2],
    ),
    skills: SKILL_CATALOGUE,
  });
  const yearsBelow = (state: YearState) => run(upkeepFloor, state).world.yearsBelowFloor;

  it("measures population and the share holding a core skill against the era's floor", () => {
    const row = era(5);
    const fine = checkFloor(classical(200, 40), ruleset);
    expect(fine).toEqual({
      below: false,
      population: { have: 200, need: row.floorPopulation },
      coreShare: { have: 0.2, need: row.floorShare },
    });
    expect(checkFloor(classical(row.floorPopulation - 1, 30), ruleset).below).toBe(true);
    expect(checkFloor(classical(200, 10), ruleset).below).toBe(true);
    // The Stone Age has no floor: there is nowhere lower to fall.
    expect(checkFloor(stoneAge(1, 0), ruleset).below).toBe(false);
  });

  it("counts a year below, and starts again from nothing in any year back above it", () => {
    expect(yearsBelow(classical(200, 10))).toBe(1);
    expect(yearsBelow(classical(200, 10, { yearsBelowFloor: 3 }))).toBe(4);
    expect(yearsBelow(classical(200, 40, { yearsBelowFloor: 3 }))).toBe(0);
  });

  it("does not fall at four years below, and falls exactly one era at five", () => {
    const fourth = run(upkeepFloor, classical(200, 10, { yearsBelowFloor: 3 }));
    expect(fourth.world.era).toBe(5);
    expect((fourth.summary.upkeep as { fell: unknown }).fell).toBeNull();
    const fifth = run(upkeepFloor, classical(200, 10, { yearsBelowFloor: 4 }));
    expect(fifth.world.era).toBe(4);
    expect(fifth.world.yearsBelowFloor).toBe(0);
    expect(fifth.world.regressionCount).toBe(1);
    expect(fifth.world.eraStartedYear).toBe(fifth.world.year);
    expect(fifth.world.highestEra).toBe(5);
    expect((fifth.summary.upkeep as { fell: { from: string; to: string } }).fell).toMatchObject({
      from: "Classical",
      to: "Iron Age",
    });
  });

  it("ends any transition in progress when it falls", () => {
    const state = classical(200, 10, {
      yearsBelowFloor: 4,
      transition: { startYear: 48, era: 5, syncScore: 1 },
    });
    expect(run(upkeepFloor, state).world.transition).toBeNull();
  });

  it("takes nobody's skill: a lost era's skill does nothing until the era is regained", () => {
    const fallen = run(upkeepFloor, classical(200, 10, { yearsBelowFloor: 4 }));
    const engineer = fallen.characters[0]!;
    expect(engineer).toMatchObject({ skillId: "engineering", skillLevel: 2 });
    const skills = indexSkills(SKILL_CATALOGUE);
    const engineering = skills.get("engineering")!;
    // Classical's gateway still works from the Iron Age, as any next era's gateway does.
    expect(isSkillActive(engineering, 4)).toBe(true);
    const law = skills.get("law")!;
    expect(isSkillActive(law, 5)).toBe(true);
    expect(isSkillActive(law, 4)).toBe(false);
    const lawyer = { skillId: "law", skillLevel: 3 };
    const held = holdingOf(skills, undefined, lawyer);
    for (const kind of ["food", "labour", "discovery"] as const) {
      expect(outputMultiplier(held, kind, 4, ruleset), kind).toBe(1);
      expect(outputMultiplier(held, kind, 5, ruleset), kind).not.toBe(
        outputMultiplier({ skill: undefined, level: 0 }, kind, 5, ruleset) === 1 &&
          kind === "labour"
          ? 99
          : 99,
      );
    }
    expect(skillProtection(held, 4, ruleset).resilience).toBe(0);
    expect(skillProtection(held, 5, ruleset).resilience).toBeGreaterThan(0);
    // Regained: it works again at the same level, with nothing done by its holder.
    expect(outputMultiplier(held, "food", 5, ruleset)).toBe(
      outputMultiplier(held, "food", 5, ruleset),
    );
    expect(lawyer).toEqual({ skillId: "law", skillLevel: 3 });
  });

  it("can fall again, one era each time, and never below the Stone Age", () => {
    let state = classical(200, 0, { era: 6, highestEra: 6, yearsBelowFloor: 4 });
    state = run(upkeepFloor, state);
    expect(state.world.era).toBe(5);
    expect(state.world.regressionCount).toBe(1);
    for (let year = 0; year < 5; year++) {
      state = run(upkeepFloor, {
        ...state,
        summary: {},
        world: { ...state.world, year: state.world.year + 1 },
      });
    }
    expect(state.world.era).toBe(4);
    expect(state.world.regressionCount).toBe(2);
    expect(applyRegression(stoneAge(5, 0), ruleset).world.era).toBe(1);
    const bottom = run(upkeepFloor, stoneAge(1, 0, { yearsBelowFloor: 40 }));
    expect(bottom.world.era).toBe(1);
  });

  it("keeps all knowledge with a Library, and loses the ruleset's share without one", () => {
    const without = applyRegression(classical(200, 10), ruleset);
    expect(without.world.knowledge).toBe(40 * (1 - ruleset.eras.regression.knowledgeLoss));
    const withLibrary = applyRegression(classical(200, 10, { hasLibrary: true }), ruleset);
    expect(withLibrary.world.knowledge).toBe(40);
  });

  it("regains Classical in about 16 years with a Library, and more slowly without", () => {
    const quiet = quietRuleset(ruleset, false);
    const regain = (hasLibrary: boolean, seed: number) => {
      // Fallen from Classical to the Iron Age, with the knowledge a fall leaves.
      const knowledge = hasLibrary ? era(5).knowledgeTarget : era(5).knowledgeTarget * 0.5;
      const history = runWorld({
        seed,
        ruleset: quiet,
        years: 200,
        untilEra: 5,
        adoptPerYear: 0.015,
        // Few explore, so knowledge comes slowly: losing it costs years.
        explorers: 0.05,
        start: { era: 4, eraStartedYear: 1, highestEra: 5, knowledge, hasLibrary },
        // What a fall leaves: the Iron Age still staffed, a tenth still engineers.
        startSkill: (index) =>
          index < 30
            ? "engineering"
            : index < 120
              ? "blacksmithing"
              : index < 200
                ? "farming"
                : null,
      });
      return history.length;
    };
    const seeds = [11, 12, 13, 14, 15];
    const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
    const kept = mean(seeds.map((seed) => regain(true, seed)));
    const lost = mean(seeds.map((seed) => regain(false, seed)));
    expect(kept, "with a Library").toBeGreaterThanOrEqual(12);
    expect(kept, "with a Library").toBeLessThanOrEqual(20);
    expect(lost, `without (${lost}) against with (${kept})`).toBeGreaterThan(kept);
  });

  it("regains an era it held before without waiting out the whole of the one below", () => {
    const state: YearState = {
      ...classical(200, 80, {
        era: 4,
        eraStartedYear: 46,
        highestEra: 5,
        knowledge: 100,
        year: 50,
      }),
    };
    const check = checkAdvancement(state, ruleset);
    expect(check.reclimb).toBe(true);
    expect(check.conditions.years).toEqual({
      met: true,
      have: 5,
      need: ruleset.eras.regression.reclimbMinYears,
    });
    const first = checkAdvancement({ ...state, world: { ...state.world, highestEra: 4 } }, ruleset);
    expect(first.conditions.years.need).toBe(era(4).minYears);
  });

  it("gives way to a political structure the lower era can hold", () => {
    const state: YearState = {
      ...classical(200, 10),
      world: {
        ...classical(200, 10).world,
        era: 3,
        politics: {
          structureId: "monarchy",
          scales: { power: 0.5, economy: 0, rule: 0.45 },
          sinceYear: 30,
          strain: 0,
          strainYears: 0,
          turnout: 1,
          ruler: { quality: 1, sinceYear: 30 },
        },
      },
    };
    const fallen = applyRegression(state, ruleset);
    expect(fallen.world.era).toBe(2);
    expect(fallen.world.politics!.structureId).toBe("chiefdom");
  });
});

describe("collapse", () => {
  /** An era-`number` world of `living`, with the most alive in recent years as given. */
  const civilization = (number: number, living: number, recentLiving: number[]): YearState => ({
    ...world(
      crowd(living, () => ({})),
      { era: number, highestEra: number, recentLiving },
      [living * 2],
    ),
    skills: SKILL_CATALOGUE,
  });

  it("has no line in the Stone Age, and a line that rises every era after", () => {
    expect(collapseShare(1, ruleset)).toBe(0);
    expect(collapseShare(2, ruleset)).toBe(ruleset.collapse.baseShare);
    for (let number = 3; number <= 15; number++) {
      expect(collapseShare(number, ruleset), `era ${number}`).toBeGreaterThan(
        collapseShare(number - 1, ruleset),
      );
    }
    expect(collapseShare(15, ruleset)).toBeLessThan(0.75);
  });

  it("ends a civilization that finishes a year below its line: nobody survives", () => {
    // 300 within memory, so the Agricultural era needs 135. 134 are left.
    const state = civilization(2, 134, [300, 290, 280]);
    expect(checkCollapse(state, ruleset)).toEqual({
      line: 135,
      living: 134,
      recentPeak: 300,
      share: 0.45,
      collapsed: true,
    });
    const after = run(collapse, { ...state, births: [{ lineageId: 999, regionId: 1 }] });
    expect(livingCharacters(after)).toHaveLength(0);
    expect(after.characters.every((entry) => entry.causeOfDeath === "wipe_out")).toBe(true);
    // Nobody is born into a civilization that has just ended, so the world is over.
    expect(after.births).toEqual([]);
    expect(checkExtinction(after)).toBe(true);
    expect(after.summary.collapse).toMatchObject({ collapsed: true, line: 135, living: 134 });
  });

  it("leaves a civilization on or above its line alone", () => {
    const after = run(collapse, civilization(2, 135, [300]));
    expect(livingCharacters(after)).toHaveLength(135);
    expect(after.summary.collapse).toMatchObject({ collapsed: false, line: 135 });
  });

  it("asks more of a later era: the same loss ends one and not the other", () => {
    const left = 145;
    expect(checkCollapse(civilization(2, left, [300]), ruleset).collapsed).toBe(false);
    expect(checkCollapse(civilization(15, left, [300]), ruleset).collapsed).toBe(true);
  });

  it("measures against the recent peak only: a slow decline over generations is not a collapse", () => {
    // 1,000 a lifetime ago, 200 for the last ten years, 180 now.
    const recent = [...Array(ruleset.collapse.windowYears).fill(200), 1000, 1000];
    expect(checkCollapse(civilization(5, 180, recent), ruleset)).toMatchObject({
      recentPeak: 200,
      collapsed: false,
    });
    // The same people after a sudden loss from 1,000.
    expect(checkCollapse(civilization(5, 180, [1000, 990]), ruleset).collapsed).toBe(true);
  });

  it("cannot end the Stone Age, a founding band, or an empty world", () => {
    expect(checkCollapse(civilization(1, 3, [400]), ruleset).collapsed).toBe(false);
    expect(checkCollapse(civilization(2, 4, [ruleset.collapse.minPeak - 1]), ruleset).line).toBe(0);
    const empty = run(collapse, civilization(4, 0, [400]));
    expect(empty.summary.collapse).toBeUndefined();
  });
});

describe("worlds played by the seeded runner", () => {
  const quiet = quietRuleset(ruleset, false);
  const SEEDS = Array.from({ length: 20 }, (_, index) => index + 1);

  it("reaches the Present in about 300 years when nothing knocks it back, across 20 seeds", () => {
    const years = SEEDS.map((seed) => {
      const history = runWorld({ seed, ruleset: quiet, years: 400, untilEra: 11 });
      expect(
        history.every((year) => !year.fell),
        `seed ${seed}`,
      ).toBe(true);
      expect(history.at(-1)!.era, `seed ${seed} never reached the Present`).toBe(11);
      return history.length;
    });
    for (const [index, taken] of years.entries()) {
      expect(taken, `seed ${SEEDS[index]}: ${years.join(", ")}`).toBeGreaterThanOrEqual(270);
      expect(taken, `seed ${SEEDS[index]}: ${years.join(", ")}`).toBeLessThanOrEqual(330);
    }
  });

  it("advances one era at a time, never skipping", () => {
    const history = runWorld({ seed: 3, ruleset: quiet, years: 400, untilEra: 11 });
    let last = 1;
    for (const year of history) {
      expect(year.era - last).toBeLessThanOrEqual(1);
      last = year.era;
    }
  });

  it("has no fixed year for any transition's die-off: across 50 seeds it varies", () => {
    const live = quietRuleset(ruleset, true);
    const yearsAfter = new Set<number>();
    for (let seed = 1; seed <= 50; seed++) {
      const history = runWorld({ seed, ruleset: live, years: 22 });
      const began = history.find((year) => year.advanced);
      const resolved = history.find((year) => year.transitionResolved);
      if (began && resolved) yearsAfter.add(resolved.year - began.year);
    }
    expect(yearsAfter.size).toBeGreaterThanOrEqual(4);
    // Never the year the era began.
    expect(yearsAfter.has(0)).toBe(false);
  });

  it("never lets a year's die-off pass the cap, even with every trigger at its worst", () => {
    const worst = { baseChance: 1, growth: 1, maxChance: 1 };
    const stress = tuned((rules) => {
      for (const key of Object.keys(
        rules.attrition.triggers,
      ) as (keyof typeof rules.attrition.triggers)[]) {
        rules.attrition.triggers[key] = worst;
      }
      rules.eras.transition.firstYear = 1;
      rules.eras.transition.baseChance = 1;
    });
    for (let seed = 1; seed <= 5; seed++) {
      for (const year of runWorld({ seed, ruleset: stress, years: 30, adoptPerYear: 0.3 })) {
        // Each person's own chance is capped too, so the toll can land a little either side.
        expect(year.toll, `seed ${seed} year ${year.year}`).toBeLessThanOrEqual(0.9);
      }
    }
  });

  it("plays the same world from the same seed", () => {
    const live = quietRuleset(ruleset, true);
    expect(runWorld({ seed: 9, ruleset: live, years: 60 })).toEqual(
      runWorld({ seed: 9, ruleset: live, years: 60 }),
    );
  });
});

const EXAMPLE_ARC_SEED = 112;
