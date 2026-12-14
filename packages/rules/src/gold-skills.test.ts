import { describe, expect, it } from "vitest";
import {
  GOALS_PER_LIFE,
  GOAL_CATALOGUE,
  type GoalDef,
  RULESET_DEFAULTS,
  type Ruleset,
  SKILL_CATALOGUE,
  SKILL_ROLES,
  type SkillDef,
  type YearCharacter,
  type YearState,
  adoptionIndicator,
  adoptionRiskModifier,
  applyToll,
  checkLearn,
  computeAdoptionShares,
  computeEarnings,
  computeSurvivalScores,
  createStepRegistry,
  drawGoals,
  evaluateGoals,
  evaluateTitles,
  indexSkills,
  outputMultiplier,
  parseSkillCatalogue,
  resolveExplore,
  rngFor,
  runYearSteps,
  runYearStep,
  skillProtection,
  survivalInputs,
  tally,
  updateLineageRecord,
} from "./index";
import { crowd, person, world } from "./test-support";

/**
 * Gold and skills: every rule the founder set for the phase, at the level of the
 * rules engine. docs/TEST_MATRIX.md maps each rule to the tests here and in the
 * API and worker suites.
 */

const ruleset: Ruleset = RULESET_DEFAULTS;
const skills = indexSkills(SKILL_CATALOGUE);
const skill = (id: string): SkillDef => skills.get(id)!;
const inEra = (state: YearState, era: number): YearState => ({
  ...state,
  world: { ...state.world, era },
  skills: SKILL_CATALOGUE,
  goalCatalogue: GOAL_CATALOGUE,
});
/** A year from the tally to the gold, with the handlers every year has. */
const close = (state: YearState, rules: Ruleset = ruleset) => {
  const registry = createStepRegistry();
  registry.tally.push(tally);
  return runYearSteps(state, registry, rules);
};
const entriesOf = (state: YearState, id: number) =>
  (state.goldEntries ?? [])
    .filter((entry) => entry.characterId === id)
    .map((entry) => [entry.reason, entry.amount]);

describe("the skill catalogue", () => {
  const ofEra = (era: number) =>
    SKILL_CATALOGUE.filter((entry) => entry.era === era).map((entry) => entry.name);

  it("has Hunting and gathering alone in the Stone Age, and Farming as the Agricultural gateway", () => {
    expect(ofEra(1)).toEqual(["Hunting and gathering"]);
    expect(ofEra(2)).toEqual(["Farming", "Herding", "Pottery and storage"]);
    expect(skill("farming")).toMatchObject({ era: 2, isGateway: true });
    expect(skill("hunting_gathering")).toMatchObject({ isStarting: true, isGateway: false });
  });

  it("holds every skill of the era table exactly once, in its era", () => {
    const table: Record<number, string[]> = {
      3: ["Metalworking", "Trade", "Writing"],
      4: ["Blacksmithing", "Warfare", "Administration"],
      5: ["Engineering", "Law", "Philosophy", "Medicine"],
      6: ["Masonry", "Guild crafts", "Scholarship", "Chivalry"],
      7: ["Navigation", "Printing", "Banking", "Natural science"],
      8: ["Manufacturing", "Mining", "Steam engineering", "Public health"],
      9: ["Electricity", "Mass production", "Aviation", "Nuclear physics"],
      10: ["Computing", "Networks", "Biotechnology", "Global finance"],
      11: ["Artificial intelligence", "Renewable energy", "Spaceflight", "Climate engineering"],
      12: ["Fusion power", "Robotics", "Genetic engineering", "Orbital industry"],
      13: ["Space colonisation", "Closed ecosystems", "Asteroid mining", "Terraforming"],
      14: ["Stellar engineering", "Megastructures", "Planetary governance", "Deep-space medicine"],
      15: ["Interstellar travel", "Generation ships", "Suspended animation", "Stellar cartography"],
    };
    for (const [era, names] of Object.entries(table)) {
      expect(ofEra(Number(era))).toEqual(names);
      // The first skill listed for an era is its gateway, and the only one.
      expect(
        SKILL_CATALOGUE.filter((entry) => entry.era === Number(era) && entry.isGateway).map(
          (entry) => entry.name,
        ),
      ).toEqual([names[0]]);
    }
    expect(new Set(SKILL_CATALOGUE.map((entry) => entry.id)).size).toBe(SKILL_CATALOGUE.length);
    expect(new Set(SKILL_CATALOGUE.map((entry) => entry.name)).size).toBe(SKILL_CATALOGUE.length);
    expect(SKILL_CATALOGUE).toHaveLength(54);
  });

  it("gives every skill one of the four roles, and refuses any other", () => {
    for (const entry of SKILL_CATALOGUE) expect(SKILL_ROLES).toContain(entry.role);
    expect(() => parseSkillCatalogue([{ ...skill("farming"), role: "wizard" }])).toThrow();
    expect(() => parseSkillCatalogue([skill("farming"), skill("farming")])).toThrow(/twice/);
  });

  it("makes Farming and the starting skill free, and everything else 5 gold, then 15 and 40", () => {
    expect(skill("farming").cost).toBe(0);
    expect(skill("hunting_gathering").cost).toBe(0);
    for (const entry of SKILL_CATALOGUE) {
      if (entry.id === "farming" || entry.isStarting) continue;
      expect(entry.cost).toBe(5);
      expect(entry.upgradeCosts).toEqual([15, 40]);
    }
    expect(skill("farming").upgradeCosts).toEqual([15, 40]);
  });

  it("gives every skill a safe band inside 0 to 1 and at least one risk tag", () => {
    for (const entry of SKILL_CATALOGUE) {
      expect(entry.safeBandMin).toBeGreaterThanOrEqual(0);
      expect(entry.safeBandMax).toBeLessThanOrEqual(1);
      expect(entry.safeBandMin).toBeLessThan(entry.safeBandMax);
      expect(entry.riskTags.length).toBeGreaterThanOrEqual(1);
    }
  });

  it("narrows the bands with each era", () => {
    expect(skill("mass_production").safeBandMax).toBeLessThan(skill("herding").safeBandMax);
    expect(skill("megastructures").safeBandMax).toBeLessThan(skill("metalworking").safeBandMax);
  });

  it("puts the founder's examples in their roles, and tags Warfare with conflict", () => {
    const roles = (ids: string[]) => [...new Set(ids.map((id) => skill(id).role))];
    expect(roles(["farming", "manufacturing", "renewable_energy"])).toEqual(["producer"]);
    expect(roles(["masonry", "engineering", "public_health"])).toEqual(["builder"]);
    expect(roles(["administration", "law", "banking", "networks"])).toEqual(["organiser"]);
    expect(roles(["warfare", "medicine", "climate_engineering"])).toEqual(["protector"]);
    expect(skill("warfare").riskTags).toContain("conflict");
  });
});

describe("gold: what a year pays", () => {
  const context: Parameters<typeof computeEarnings>[1] = {
    earning: true,
    deficit: false,
    discoveries: 0,
    goalsCompleted: 0,
    commonGoodCarried: null,
  };
  const pay = (overrides: Partial<YearCharacter>, extra: Partial<typeof context> = {}) =>
    computeEarnings(person(1, overrides), { ...context, ...extra }, ruleset).map((entry) => [
      entry.reason,
      entry.amount,
    ]);

  it("pays nothing at all in the Stone Age", () => {
    expect(pay({}, { earning: false, discoveries: 1, goalsCompleted: 1, deficit: true })).toEqual(
      [],
    );
    const after = close(world([person(1), person(2, { action: "explore" })]));
    expect(after.goldEntries).toEqual([]);
    expect(after.characters.map((entry) => entry.gold)).toEqual([0, 0]);
  });

  it("pays 1 for a year survived after the Stone Age, and nothing for a year of rest", () => {
    expect(pay({ action: "work" })).toEqual([["daily", 1]]);
    expect(pay({ action: "explore" })).toEqual([["daily", 1]]);
    expect(pay({ action: "learn" })).toEqual([["daily", 1]]);
    expect(pay({ action: "rest" })).toEqual([]);
    expect(pay({ action: "rest" }, { deficit: true, discoveries: 1 })).toEqual([]);
  });

  it("pays 10 for a discovery and 5 for a goal, on top of the year", () => {
    expect(pay({ action: "explore" }, { discoveries: 1 })).toEqual([
      ["daily", 1],
      ["discovery", 10],
    ]);
    expect(pay({}, { goalsCompleted: 2 })).toEqual([
      ["daily", 1],
      ["goal", 10],
    ]);
    // The literal amounts, so a ruleset edit cannot move them unnoticed.
    expect(ruleset.gold).toMatchObject({
      survivorPay: 1,
      discoveryPay: 10,
      goalPay: 5,
      deficitWorkPay: 1,
      commonGoodPay: 1,
    });
  });

  it("pays 1 extra for Work in a year that grew less food than it needed, and only then", () => {
    expect(pay({ action: "work" }, { deficit: true })).toEqual([
      ["daily", 1],
      ["deficit_work", 1],
    ]);
    expect(pay({ action: "explore" }, { deficit: true })).toEqual([["daily", 1]]);

    // Through a whole year: 2 work and 8 rest grow 6 food against 10 eaten.
    const lean = close(
      inEra(world([...crowd(2), ...crowd(8, () => ({ action: "rest" }), 3)], {}, [50]), 2),
    );
    expect(entriesOf(lean, 1)).toEqual([
      ["daily", 1],
      ["deficit_work", 1],
    ]);
    expect(entriesOf(lean, 3)).toEqual([]);
    // Everyone working: no deficit, no bonus.
    const fed = close(inEra(world(crowd(10), {}, [50]), 2));
    expect(entriesOf(fed, 1)).toEqual([["daily", 1]]);
  });

  it("counts a missed turn's default Work as Work", () => {
    expect(pay({ action: "work", submitted: false, missedTurns: 1 }, { deficit: true })).toEqual([
      ["daily", 1],
      ["deficit_work", 1],
    ]);
  });

  it("pays 1 extra for the common-good answer only when that side carries", () => {
    expect(pay({ dilemmaAnswer: "a" }, { commonGoodCarried: "a" })).toEqual([
      ["daily", 1],
      ["common_good", 1],
    ]);
    expect(pay({ dilemmaAnswer: "b" }, { commonGoodCarried: "a" })).toEqual([["daily", 1]]);
    // The common-good side lost: nobody is paid for it.
    const lost = close({
      ...inEra(world([person(1, { dilemmaAnswer: "a" }), person(2, { dilemmaAnswer: "b" })]), 2),
      dilemma: { commonGood: "a", carried: "b" },
    });
    expect(entriesOf(lost, 1)).not.toContainEqual(["common_good", 1]);
    const won = close({
      ...inEra(world([person(1, { dilemmaAnswer: "a" }), person(2, { dilemmaAnswer: "b" })]), 2),
      dilemma: { commonGood: "a", carried: "a" },
    });
    expect(entriesOf(won, 1)).toContainEqual(["common_good", 1]);
    expect(entriesOf(won, 2)).not.toContainEqual(["common_good", 1]);
  });

  it("destroys the gold of the dead, pays them nothing, and keeps balance equal to the ledger", () => {
    const before = inEra(
      world([
        person(1, { gold: 30, alive: false, causeOfDeath: "attrition" }),
        person(2, { gold: 4 }),
      ]),
      2,
    );
    const after = close(before);
    expect(after.characters.map((entry) => entry.gold)).toEqual([0, 5]);
    expect(entriesOf(after, 1)).toEqual([["destroyed", -30]]);
    for (const character of after.characters) {
      const was = before.characters.find((entry) => entry.id === character.id)!.gold;
      const moved = entriesOf(after, character.id).reduce(
        (sum, [, amount]) => sum + Number(amount),
        0,
      );
      expect(character.gold).toBe(was + moved);
    }
  });
});

describe("learning a skill", () => {
  const learner = (overrides = {}) => ({
    learnFromYear: 13,
    gold: 0,
    skillId: null as string | null,
    skillLevel: 0,
    ...overrides,
  });

  it("blocks a child: born in year 10, refused in year 12 and allowed in year 13", () => {
    const born10 = learner({ learnFromYear: 10 + ruleset.births.childhoodYears });
    expect(checkLearn(born10, skill("farming"), "learn", { year: 12, era: 1 }, ruleset)).toEqual({
      ok: false,
      error: "CHILDHOOD",
    });
    expect(checkLearn(born10, skill("farming"), "learn", { year: 13, era: 1 }, ruleset)).toEqual({
      ok: true,
      cost: 0,
      skillId: "farming",
      level: 1,
    });
    expect(ruleset.births.childhoodYears).toBe(3);
  });

  it("makes Farming free in the Stone Age for a character with no gold", () => {
    expect(checkLearn(learner(), skill("farming"), "learn", { year: 20, era: 1 }, ruleset)).toEqual(
      { ok: true, cost: 0, skillId: "farming", level: 1 },
    );
  });

  it("charges 5 gold for any other skill: refused with 4, allowed with 5", () => {
    const at = { year: 20, era: 2 };
    expect(checkLearn(learner({ gold: 4 }), skill("herding"), "learn", at, ruleset)).toEqual({
      ok: false,
      error: "INSUFFICIENT_GOLD",
      short: 1,
    });
    expect(checkLearn(learner({ gold: 5 }), skill("herding"), "learn", at, ruleset)).toMatchObject({
      ok: true,
      cost: 5,
    });
  });

  it("upgrades for 15 and then 40, and never a third time", () => {
    const at = { year: 20, era: 2 };
    const holding = (skillLevel: number, gold = 100) =>
      learner({ skillId: "farming", skillLevel, gold });
    expect(checkLearn(holding(1), skill("farming"), "upgrade", at, ruleset)).toMatchObject({
      ok: true,
      cost: 15,
      level: 2,
    });
    expect(checkLearn(holding(2), skill("farming"), "upgrade", at, ruleset)).toMatchObject({
      ok: true,
      cost: 40,
      level: 3,
    });
    expect(checkLearn(holding(3), skill("farming"), "upgrade", at, ruleset)).toEqual({
      ok: false,
      error: "MAX_LEVEL",
    });
    expect(checkLearn(holding(1, 14), skill("farming"), "upgrade", at, ruleset)).toMatchObject({
      error: "INSUFFICIENT_GOLD",
      short: 1,
    });
    expect(ruleset.skills.maxUpgradeLevel).toBe(2);
  });

  it("refuses a later era's skill, a lost era's skill, the starting skill and an unknown one", () => {
    const rich = learner({ gold: 100 });
    const refuse = { ok: false, error: "SKILL_NOT_AVAILABLE" };
    expect(checkLearn(rich, skill("herding"), "learn", { year: 20, era: 1 }, ruleset)).toEqual(
      refuse,
    );
    expect(checkLearn(rich, skill("warfare"), "learn", { year: 20, era: 2 }, ruleset)).toEqual(
      refuse,
    );
    // The next era's gateway is the one skill of a later era that can be learned.
    expect(
      checkLearn(rich, skill("metalworking"), "learn", { year: 20, era: 2 }, ruleset),
    ).toMatchObject({ ok: true, cost: 5 });
    // After a fall back from the Bronze Age to the Agricultural era, Trade is lost.
    expect(checkLearn(rich, skill("trade"), "learn", { year: 20, era: 2 }, ruleset)).toEqual(
      refuse,
    );
    expect(
      checkLearn(rich, skill("hunting_gathering"), "learn", { year: 20, era: 2 }, ruleset),
    ).toEqual(refuse);
    expect(checkLearn(rich, undefined, "learn", { year: 20, era: 2 }, ruleset)).toEqual(refuse);
  });

  it("cannot be used to upgrade a skill that is not held, or to relearn the one held", () => {
    const farmer = learner({ skillId: "farming", skillLevel: 2, gold: 100 });
    const at = { year: 20, era: 2 };
    expect(checkLearn(farmer, skill("herding"), "upgrade", at, ruleset)).toMatchObject({
      error: "SKILL_NOT_HELD",
    });
    expect(checkLearn(farmer, skill("farming"), "learn", at, ruleset)).toMatchObject({
      error: "SKILL_ALREADY_HELD",
    });
  });

  it("takes effect when the year closes: gold spent, old skill replaced, level back to 1", () => {
    const state = inEra(
      world([
        person(1, {
          gold: 9,
          skillId: "farming",
          skillLevel: 3,
          action: "learn",
          learn: { skillId: "herding", mode: "learn" },
        }),
        person(2, {
          gold: 20,
          skillId: "farming",
          skillLevel: 1,
          action: "learn",
          learn: { skillId: "farming", mode: "upgrade" },
        }),
        // Chose to learn, then could not afford it when the year closed.
        person(3, { gold: 2, action: "learn", learn: { skillId: "herding", mode: "learn" } }),
        // Dead before the year closed: learns nothing, pays nothing.
        person(4, {
          gold: 50,
          alive: false,
          causeOfDeath: "attrition",
          action: "learn",
          learn: { skillId: "herding", mode: "learn" },
        }),
      ]),
      2,
    );
    const after = runYearStep(state, "goldAndPublish", createStepRegistry(), ruleset);
    // 9 - 5 for the skill + 1 for the year; 20 - 15 + 1; 2 + 1; destroyed.
    expect(after.characters.map((c) => [c.skillId ?? null, c.skillLevel ?? 0, c.gold])).toEqual([
      ["herding", 1, 5],
      ["farming", 2, 6],
      [null, 0, 3],
      [null, 0, 0],
    ]);
    expect(entriesOf(after, 1)).toEqual([
      ["learn_spend", -5],
      ["daily", 1],
    ]);
    expect(entriesOf(after, 4)).toEqual([["destroyed", -50]]);
    expect(after.summary.learning).toEqual({ learned: { herding: 1 }, upgrades: 1 });
  });

  it("writes no ledger entry for free Farming in the Stone Age", () => {
    const state = inEra(
      world([person(1, { action: "learn", learn: { skillId: "farming", mode: "learn" } })]),
      1,
    );
    const after = runYearStep(state, "goldAndPublish", createStepRegistry(), ruleset);
    expect(after.characters[0]).toMatchObject({ skillId: "farming", skillLevel: 1, gold: 0 });
    expect(after.goldEntries).toEqual([]);
  });
});

describe("what a skill does", () => {
  const food = (skillId: string | null, level: number, era: number) =>
    outputMultiplier({ skill: skillId ? skill(skillId) : undefined, level }, "food", era, ruleset);

  it("raises output with each level: level 3 above level 1 above no skill", () => {
    expect(food("farming", 3, 2)).toBeGreaterThan(food("farming", 1, 2));
    expect(food("farming", 1, 2)).toBeGreaterThan(food(null, 0, 2));
    expect(food(null, 0, 2)).toBe(1);
    // In the tally: a level 3 farmer, a level 1 farmer and an unskilled worker.
    const produced = (overrides: Partial<YearCharacter>) =>
      (
        runYearStep(
          inEra(world([person(1, overrides)]), 2),
          "tally",
          { ...createStepRegistry(), tally: [tally] },
          ruleset,
        ).summary.tally as { food: { produced: number } }
      ).food.produced;
    expect(produced({ skillId: "farming", skillLevel: 3 })).toBeGreaterThan(
      produced({ skillId: "farming", skillLevel: 1 }),
    );
    expect(produced({ skillId: "farming", skillLevel: 1 })).toBeGreaterThan(produced({}));
    // Unskilled in the Agricultural era: hunting and gathering, an era out of date.
    expect(produced({})).toBe(ruleset.stoneAge.workFood * (1 - ruleset.skills.oldEraOutputPenalty));
  });

  it("keeps hunting and gathering at full output in the Stone Age, and reduced in every era after", () => {
    const hunter = (era: number) =>
      (
        runYearStep(
          inEra(world([person(1)]), era),
          "tally",
          { ...createStepRegistry(), tally: [tally] },
          ruleset,
        ).summary.tally as { food: { produced: number } }
      ).food.produced;
    expect(hunter(1)).toBe(2);
    // A quarter less once the world has moved on: still enough to feed themselves.
    expect(hunter(2)).toBe(1.5);
    expect(hunter(8)).toBe(1.5);
    expect(hunter(2)).toBeGreaterThan(ruleset.stoneAge.foodPerPerson);
    // Less than the basic work of the era: a level 1 farmer grows 4.
    const farmer = runYearStep(
      inEra(world([person(1, { skillId: "farming", skillLevel: 1 })]), 2),
      "tally",
      { ...createStepRegistry(), tally: [tally] },
      ruleset,
    ).summary.tally as { food: { produced: number } };
    expect(farmer.food.produced).toBe(4);
    // It gives no protection in a die-off, in any era: only a learned skill does.
    const [score] = computeSurvivalScores(
      survivalInputs(inEra(world([person(1), person(2)]), 2), ruleset),
      0.2,
      "attrition",
      ruleset,
      rngFor(1, 1, "luck"),
      { causeTags: ["famine"] },
    ).scores;
    expect(score!.protection.total).toBe(0);
  });

  it("keeps an old era's skill working at reduced output, by the ruleset's penalty, never zero", () => {
    const fresh = food("farming", 1, 2);
    const old = food("farming", 1, 4);
    expect(old).toBeCloseTo(fresh * (1 - ruleset.skills.oldEraOutputPenalty));
    expect(old).toBeGreaterThan(0);
    const harsher = { ...ruleset, skills: { ...ruleset.skills, oldEraOutputPenalty: 0.5 } };
    expect(outputMultiplier({ skill: skill("farming"), level: 1 }, "food", 4, harsher)).toBeCloseTo(
      fresh * 0.5,
    );
  });

  it("gives base output only for a lost era's skill, and works again once the era is regained", () => {
    // Trade belongs to the Bronze Age (3). The world has fallen back to era 2.
    expect(outputMultiplier({ skill: skill("trade"), level: 2 }, "food", 2, ruleset)).toBe(1);
    expect(skillProtection({ skill: skill("trade"), level: 2 }, 2, ruleset).resilience).toBe(0);
    // Regained: the same character, the same skill and level, nothing paid again.
    expect(outputMultiplier({ skill: skill("trade"), level: 2 }, "food", 3, ruleset)).toBeCloseTo(
      skill("trade").output.food + skill("trade").output.perLevel,
    );
    expect(
      skillProtection({ skill: skill("trade"), level: 2 }, 3, ruleset).resilience,
    ).toBeGreaterThan(0);
  });

  it("makes a fully prepared character about half as likely to die, over 10,000 rolls", () => {
    // Level 3, a skill relevant to the cause, no missed turn; against an unprepared worker.
    const prepared = { skillId: "farming", skillLevel: 3 };
    const state = inEra(world([person(1, prepared), person(2), ...crowd(198, () => ({}), 3)]), 2);
    let preparedDeaths = 0;
    let unpreparedDeaths = 0;
    for (let seed = 1; seed <= 10_000; seed++) {
      const { state: after } = applyToll(
        { ...state, world: { ...state.world, seed } },
        {
          toll: 0.3,
          cause: "attrition",
          causeOfDeath: "attrition",
          causeTags: ["famine"],
          ruleset,
          stream: (key) => rngFor(seed, 50, `test.${key}`),
        },
      );
      if (!after.characters[0]!.alive) preparedDeaths++;
      if (!after.characters[1]!.alive) unpreparedDeaths++;
    }
    const ratio = preparedDeaths / unpreparedDeaths;
    expect(ratio).toBeGreaterThan(0.45);
    expect(ratio).toBeLessThan(0.55);
  });

  it("counts a skill as relevant only to the causes it is tagged for", () => {
    // Engineering is tagged flood; Law is not. Otherwise identical.
    const state = inEra(
      world([
        person(1, { skillId: "engineering", skillLevel: 1 }),
        person(2, { skillId: "law", skillLevel: 1 }),
        ...crowd(50, () => ({}), 3),
      ]),
      5,
    );
    const scores = computeSurvivalScores(
      survivalInputs(state, ruleset),
      0.2,
      "cataclysm",
      ruleset,
      rngFor(1, 1, "luck"),
      { causeTags: ["flood"] },
    ).scores;
    expect(scores[0]!.protection.relevance).toBe(ruleset.survival.relevanceBonus);
    expect(scores[1]!.protection.relevance).toBe(0);
    expect(scores[0]!.protection.resilience).toBe(scores[1]!.protection.resilience);
  });

  it("applies rest, missed turns and the skill together, in one documented order, capped last", () => {
    // weight = action factor x (1 - protection) x missed-turn multiplier x region.
    const state = inEra(
      world([
        person(1, { action: "rest", missedTurns: 2, skillId: "farming", skillLevel: 3 }),
        ...crowd(99, () => ({}), 2),
      ]),
      2,
    );
    const [first] = computeSurvivalScores(
      survivalInputs(state, ruleset),
      0.1,
      "attrition",
      ruleset,
      rngFor(1, 1, "luck"),
      { causeTags: ["famine"] },
    ).scores;
    expect(first!.actionFactor).toBe(ruleset.risk.restRiskModifier);
    expect(first!.missedTurnMultiplier).toBe(ruleset.risk.missedTurnMultiplier ** 2);
    expect(first!.protection.total).toBeCloseTo(0.5);
    expect(first!.weight).toBeCloseTo(0.6 * 0.5 * 4);
    // Seven missed turns would be 128 times the risk: the cap still holds.
    const neglected = inEra(world([person(1, { missedTurns: 9 }), ...crowd(9, () => ({}), 2)]), 2);
    const worst = computeSurvivalScores(
      survivalInputs(neglected, ruleset),
      0.5,
      "attrition",
      ruleset,
      rngFor(1, 1, "luck"),
    ).scores[0]!;
    expect(worst.chance).toBeLessThanOrEqual(ruleset.risk.probabilityCap);
  });
});

describe("adoption shares and safe bands", () => {
  const farmers = (count: number, of = 100) =>
    crowd(of, (index) => (index < count ? { skillId: "farming", skillLevel: 1 } : {}));
  const farming = (count: number, of = 100) =>
    computeAdoptionShares(farmers(count, of), SKILL_CATALOGUE, 2).find(
      (entry) => entry.skillId === "farming",
    )!;

  it("reads 68 farmers of 100 against a band of 20 to 60 as above, elevated", () => {
    const entry = farming(68);
    expect(entry).toMatchObject({ share: 0.68, bandMin: 0.2, bandMax: 0.6, status: "above" });
    expect(adoptionIndicator(entry, ruleset)).toBe(
      "Farming adoption at 68%, transition risk elevated",
    );
  });

  it("adds exactly no risk inside the band, edges included", () => {
    for (const count of [20, 40, 60]) {
      const entry = farming(count);
      expect(entry.status).toBe("inside");
      expect(adoptionRiskModifier([entry], ruleset).total).toBe(0);
    }
    expect(adoptionIndicator(farming(40), ruleset)).toBe(
      "Farming adoption at 40%, within its safe range",
    );
  });

  it("adds risk below and above the band, more the further out", () => {
    const risk = (count: number) => adoptionRiskModifier([farming(count)], ruleset).total;
    expect(farming(10).status).toBe("below");
    expect(risk(10)).toBeGreaterThan(0);
    expect(risk(5)).toBeGreaterThan(risk(10));
    expect(risk(70)).toBeGreaterThan(0);
    expect(risk(90)).toBeGreaterThan(risk(70));
    // Held to the cap however far out.
    const capped = { ...ruleset, adoption: { ...ruleset.adoption, cap: 0.1 } };
    expect(adoptionRiskModifier([farming(100)], capped).total).toBe(0.1);
  });

  it("counts only the living, and survives a world with nobody in it", () => {
    const people = [
      ...farmers(5, 10),
      ...crowd(90, () => ({ alive: false, skillId: "farming", skillLevel: 1 }), 100),
    ];
    const entry = computeAdoptionShares(people, SKILL_CATALOGUE, 2).find(
      (found) => found.skillId === "farming",
    )!;
    expect(entry.share).toBe(0.5);
    for (const found of computeAdoptionShares([], SKILL_CATALOGUE, 2)) {
      expect(found.share).toBe(0);
      expect(found.status).toBe("inside");
    }
  });

  it("judges only skills that can be held yet, and counts the unskilled as hunter-gatherers", () => {
    // Stone Age, nobody has learned anything: everyone is a hunter-gatherer, in band.
    const stone = computeAdoptionShares(crowd(50), SKILL_CATALOGUE, 1);
    expect(stone.map((entry) => entry.skillId)).toEqual(["hunting_gathering", "farming"]);
    expect(stone[0]).toMatchObject({ share: 1, status: "inside", judged: true });
    // Next era's gateway is shown but not judged while it is still being taken up.
    expect(stone[1]).toMatchObject({ share: 0, status: "inside", judged: false });
    expect(adoptionIndicator(stone[1]!, ruleset)).toBe(
      "Farming adoption at 0%, no safe range applies in this era",
    );
    // Everyone switches to Farming: no hunters left, and that is out of band.
    const switched = computeAdoptionShares(farmers(90), SKILL_CATALOGUE, 1);
    expect(switched[0]).toMatchObject({ status: "below" });
    expect(adoptionRiskModifier(switched, ruleset).total).toBeGreaterThan(0);
    // A later era's skill is not listed at all.
    expect(stone.find((entry) => entry.skillId === "warfare")).toBeUndefined();
  });
});

describe("explore: discoveries and their chance", () => {
  const explorers = crowd(100_000, () => ({ action: "explore" as const }));
  const run = (discoveryMultiplier: number, seed = 5) =>
    resolveExplore(
      explorers,
      { era: 1, skills: new Map(), discoveryMultiplier, landToFind: false },
      ruleset,
      (key) => rngFor(seed, 9, `tally.${key}`),
    );

  // What 100,000 explorations should find at the ruleset's chance, give or take a tenth.
  const expected = 100_000 * ruleset.stoneAge.exploreDiscoveryChance;

  it("finds discoveries at the ruleset's chance: 3,500 in 100,000 explorations at 3.5%", () => {
    expect(ruleset.stoneAge.exploreDiscoveryChance).toBe(0.035);
    const found = run(1).discoveries.length;
    expect(found).toBeGreaterThanOrEqual(expected * 0.9);
    expect(found).toBeLessThanOrEqual(expected * 1.1);
  });

  it("doubles the chance under Clear skies", () => {
    const found = run(ruleset.explore.clearSkiesMultiplier).discoveries.length;
    expect(found).toBeGreaterThanOrEqual(expected * 2 * 0.9);
    expect(found).toBeLessThanOrEqual(expected * 2 * 1.1);
  });

  it("costs food for every explorer, whether or not anything is found", () => {
    expect(run(1).foodCost).toBe(100_000 * ruleset.stoneAge.exploreFoodCost);
    const state = world([...crowd(8), ...crowd(2, () => ({ action: "explore" }), 9)], {}, [20]);
    const food = (close(state).summary.tally as { food: { effortCost: number } }).food;
    expect(food.effortCost).toBe(2 * ruleset.stoneAge.exploreFoodCost);
  });

  it("finds the same things for the same world, year and seed", () => {
    expect(run(1, 77)).toEqual(run(1, 77));
    expect(run(1, 77).discoveries).not.toEqual(run(1, 78).discoveries);
  });

  it("pays the discoverer 10 gold, credits their lineage, and names them for the chronicle", () => {
    const certain = {
      ...ruleset,
      stoneAge: { ...ruleset.stoneAge, exploreDiscoveryChance: 1 },
    };
    const before = inEra(
      world(
        [person(1, { action: "explore", lineageId: 41 }), ...crowd(9, () => ({}), 2)],
        {},
        [50],
      ),
      2,
    );
    const after = close(before, certain);
    expect(entriesOf(after, 1)).toEqual([
      ["daily", 1],
      ["discovery", 10],
    ]);
    expect(after.discoveries).toEqual([{ characterId: 1, lineageId: 41, kind: "knowledge" }]);
    expect(
      updateLineageRecord(before, after).find((entry) => entry.lineageId === 41),
    ).toMatchObject({
      discoveries: 1,
    });
  });

  it("gives a scholar twice the chance", () => {
    const scholars = crowd(50_000, () => ({
      action: "explore" as const,
      skillId: "writing",
      skillLevel: 1,
    }));
    const found = resolveExplore(
      scholars,
      { era: 3, skills, discoveryMultiplier: 1, landToFind: false },
      ruleset,
      (key) => rngFor(3, 9, key),
    ).discoveries.length;
    // Half as many explorers, each with twice the chance.
    expect(found).toBeGreaterThan(expected * 0.9);
    expect(found).toBeLessThan(expected * 1.1);
  });
});

describe("personal goals", () => {
  const catalogue = GOAL_CATALOGUE;
  const goalOf = (id: string): GoalDef => catalogue.find((goal) => goal.id === id)!;

  it("draws three different goals, from the era's goals and the general pool", () => {
    for (let id = 1; id <= 200; id++) {
      const drawn = drawGoals(1, catalogue, rngFor(9, 4, `goals:${id}`));
      expect(drawn).toHaveLength(GOALS_PER_LIFE);
      expect(new Set(drawn).size).toBe(3);
      for (const goalId of drawn) expect([null, 1]).toContain(goalOf(goalId).era);
    }
    // The same character draws the same three again: there is no reroll.
    expect(drawGoals(1, catalogue, rngFor(9, 4, "goals:7"))).toEqual(
      drawGoals(1, catalogue, rngFor(9, 4, "goals:7")),
    );
  });

  it("avoids the last life's goals where the pool allows", () => {
    const last = drawGoals(1, catalogue, rngFor(9, 4, "goals:1"));
    for (let id = 2; id <= 60; id++) {
      const next = drawGoals(1, catalogue, rngFor(9, 4, `goals:${id}`), last);
      expect(next.filter((goalId) => last.includes(goalId))).toEqual([]);
    }
  });

  it("has at least four goals for each of the first three eras, and the founder's five", () => {
    for (const era of [1, 2, 3]) {
      expect(catalogue.filter((goal) => goal.era === era).length).toBeGreaterThanOrEqual(4);
    }
    expect(
      catalogue.filter((goal) => goal.era === null).map((goal) => goal.condition.type),
    ).toEqual(
      expect.arrayContaining([
        "survive_years",
        "survive_die_off",
        "make_discovery",
        "contribute_finished_project",
        "gateway_first_n",
      ]),
    );
    expect(goalOf("survive_ten_years").condition.target).toBe(10);
    expect(goalOf("gateway_first_hundred").condition.target).toBe(100);
  });

  const holding = (goalId: string, progress = 0, completedYear: number | null = null) => [
    { goalId, progress, completedYear },
  ];

  it("counts survived years: 4 of 10 after four years, complete on the tenth", () => {
    let character = person(1, { goals: holding("survive_ten_years") });
    for (let year = 1; year <= 10; year++) {
      const state = {
        ...inEra(world([character]), 2),
        world: { ...inEra(world([]), 2).world, year },
      };
      const [update] = evaluateGoals(state);
      expect(update).toMatchObject({ progress: year, completed: year === 10 });
      if (year === 4) expect(update).toMatchObject({ progress: 4, completedYear: null });
      character = person(1, { goals: [update!] });
    }
    // Completed: never judged again, so it can never pay twice.
    expect(evaluateGoals(inEra(world([character]), 2))).toEqual([]);
  });

  it("pays 5 gold once on completion, and nothing after death", () => {
    const state = inEra(
      world([
        person(1, { goals: holding("survive_ten_years", 9) }),
        person(2, {
          goals: holding("survive_ten_years", 9),
          alive: false,
          causeOfDeath: "attrition",
        }),
        // Rested through the year the goal completed: the goal is still paid.
        person(3, { goals: holding("survive_ten_years", 9), action: "rest" }),
      ]),
      2,
    );
    const after = runYearStep(state, "goldAndPublish", createStepRegistry(), ruleset);
    expect(entriesOf(after, 1)).toEqual([
      ["daily", 1],
      ["goal", 5],
    ]);
    expect(entriesOf(after, 2)).toEqual([]);
    expect(entriesOf(after, 3)).toEqual([["goal", 5]]);
    expect(after.goalUpdates!.map((update) => update.characterId)).toEqual([1, 3]);
    expect(after.summary.goals).toEqual({ completed: 2 });
  });

  it("completes a die-off goal for a survivor and a discovery goal for a discoverer", () => {
    const state: YearState = {
      ...inEra(
        world([
          person(1, { goals: holding("live_through_die_off") }),
          person(2, { goals: holding("make_discovery") }),
          person(3, { goals: holding("make_discovery") }),
        ]),
        2,
      ),
      summary: { attrition: { deaths: 4 } },
      discoveries: [{ characterId: 2, lineageId: 2, kind: "knowledge" }],
    };
    expect(evaluateGoals(state).map((update) => [update.characterId, update.completed])).toEqual([
      [1, true],
      [2, true],
    ]);
    // No die-off, no progress.
    expect(evaluateGoals({ ...state, summary: {}, discoveries: [] })).toEqual([]);
  });

  it("completes first-hundred for the first 100 to learn a gateway skill, never the 101st", () => {
    // 98 learned Farming in earlier years. Three learn it now: the third is 101st.
    const learners = [
      person(1, { submittedAt: 3000 }),
      person(2, { submittedAt: 1000 }),
      person(3, { submittedAt: 2000 }),
    ].map((entry) => ({ ...entry, goals: holding("gateway_first_hundred") }));
    const state: YearState = {
      ...inEra(world(learners, { learnedBefore: { farming: 98 } }), 1),
      learned: learners.map((entry) => ({
        characterId: entry.id,
        lineageId: entry.id,
        skillId: "farming",
        mode: "learn" as const,
        level: 1,
        cost: 0,
      })),
    };
    // Ordered by when each submitted: 2 is 99th, 3 is 100th, 1 is 101st.
    expect(evaluateGoals(state).map((update) => update.characterId)).toEqual([2, 3]);
    // Submitted at the same moment: the lower character id goes first.
    const tied = { ...state, characters: learners.map((entry) => ({ ...entry, submittedAt: 5 })) };
    expect(evaluateGoals(tied).map((update) => update.characterId)).toEqual([1, 2]);
    // An upgrade, or a skill that is not a gateway, does not count.
    const upgrade = {
      ...state,
      learned: state.learned!.map((entry) => ({ ...entry, mode: "upgrade" as const })),
    };
    expect(evaluateGoals(upgrade)).toEqual([]);
  });
});

describe("the lineage record and titles", () => {
  it("records a life's length at death, for the longest life", () => {
    const before = inEra(world([person(1, { bornYear: 13, lineageId: 7 })], { year: 50 }), 2);
    const after = {
      ...before,
      characters: [{ ...before.characters[0]!, alive: false, causeOfDeath: "attrition" }],
    };
    expect(updateLineageRecord(before, after)).toEqual([
      expect.objectContaining({ lineageId: 7, lifeEnded: 37, dieOffsSurvived: 0 }),
    ]);
  });

  it("credits a new era to those alive through it, and a die-off to its survivors only", () => {
    const before = inEra(world([person(1), person(2)]), 2);
    const after: YearState = {
      ...before,
      world: { ...before.world, era: 3 },
      characters: [
        before.characters[0]!,
        { ...before.characters[1]!, alive: false, causeOfDeath: "attrition" },
      ],
      summary: { attrition: { deaths: 1 } },
    };
    const [survivor, dead] = updateLineageRecord(before, after);
    expect(survivor).toMatchObject({
      lineageId: 1,
      erasWitnessed: 1,
      dieOffsSurvived: 1,
      lifeEnded: null,
    });
    expect(dead).toMatchObject({ lineageId: 2, erasWitnessed: 0, dieOffsSurvived: 0 });
    // A quiet year touches nobody's record.
    expect(updateLineageRecord(before, before)).toEqual([]);
  });

  it("awards a title the first time its threshold is met, and never again", () => {
    const record = {
      lives: 1,
      longestLife: 25,
      erasWitnessed: 0,
      dieOffsSurvived: 3,
      goalsCompleted: 0,
      discoveries: 1,
      projectsContributed: 0,
    };
    expect(evaluateTitles(record, [], ruleset)).toEqual(["Elder", "Survivor", "Pathfinder"]);
    expect(evaluateTitles(record, ["Elder", "Survivor", "Pathfinder"], ruleset)).toEqual([]);
    expect(evaluateTitles({ ...record, longestLife: 24 }, [], ruleset)).not.toContain("Elder");
  });
});
