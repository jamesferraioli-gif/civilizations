import { describe, expect, it } from "vitest";
import {
  FIRST_STRUCTURE,
  INSTITUTION_SKILLS,
  NEUTRAL_EFFECTS,
  type PoliticalChange,
  type PoliticsState,
  type PoliticsSummary,
  RULESET_DEFAULTS,
  type Ruleset,
  SCALE_IDS,
  SIGNAL_TARGETS,
  SKILL_CATALOGUE,
  SNAP_OUTCOMES,
  STRUCTURES,
  type Scales,
  type SeverityFactors,
  type StructureEffects,
  type YearState,
  advanceScales,
  cataclysm,
  computeAdoptionShares,
  decideChange,
  distance,
  findStructure,
  gentleDrift,
  initialPolitics,
  livingCharacters,
  moveScales,
  payGold,
  politicalChange,
  politicalEffects,
  politicalScales,
  readSignals,
  rngFor,
  rulesetSchema,
  scalePay,
  scaleTargets,
  severityFactors,
  severityScore,
  signalPush,
  snapChance,
  snapLanding,
  snapOutcome,
  starvation,
  stepContext,
  strainOf,
  strike,
  structureEffects,
  survivalInputs,
  tally,
  tollWithinCap,
  withBandWidth,
} from "./index";
import { simulatePolitics, totalPolitics } from "./politics-test-support";
import { crowd, world } from "./test-support";

/**
 * Political structures: nobody chooses one. Three scales move with what
 * everyone does; the structure is wherever they sit; a strained structure can
 * break, mildly or terribly. No structure is favoured, and neither end of any
 * scale is the right one.
 */

const ruleset: Ruleset = RULESET_DEFAULTS;
const rules = ruleset.politics;

/** The default ruleset with some political values changed. */
const tuned = (change: (politics: Ruleset["politics"]) => void): Ruleset => {
  const copy = structuredClone(ruleset) as Ruleset;
  change(copy.politics);
  return copy;
};

const structure = (id: string) => findStructure(id)!;
const at = (id: string, overrides: Partial<PoliticsState> = {}): PoliticsState => ({
  structureId: id,
  scales: { ...structure(id).centre },
  sinceYear: 1,
  strain: 0,
  strainYears: 0,
  turnout: 1,
  ruler: null,
  ...overrides,
});
const summaryOf = (state: YearState) => state.summary.politics as PoliticsSummary;
const scales = (state: YearState) =>
  politicalScales.run(state, stepContext(state.world, "politicalScales", ruleset));
const change = (state: YearState, using: Ruleset = ruleset) =>
  politicalChange.run(state, stepContext(state.world, "politicalChange", using));

describe("the catalogue", () => {
  it("has twelve structures with distinct ids, and the first is where every world begins", () => {
    expect(STRUCTURES).toHaveLength(12);
    expect(new Set(STRUCTURES.map((entry) => entry.id)).size).toBe(12);
    expect(findStructure(FIRST_STRUCTURE)?.fromEra).toBe(1);
    expect(initialPolitics(1, 1).structureId).toBe(FIRST_STRUCTURE);
  });

  it("names only structures that exist as landings", () => {
    for (const entry of STRUCTURES) {
      for (const id of [...entry.snapsTo, ...entry.collapsesTo]) {
        expect(findStructure(id), `${entry.id} -> ${id}`).toBeDefined();
      }
      expect(entry.collapsesTo.length).toBeGreaterThan(0);
    }
  });

  it("keeps every structure's own position clear of the ends of the scales", () => {
    // A structure sitting at its own position is never strained by that alone.
    for (const entry of STRUCTURES) {
      for (const scale of SCALE_IDS) {
        expect(Math.abs(entry.centre[scale]), `${entry.id} ${scale}`).toBeLessThan(
          rules.extremeFrom,
        );
      }
      expect(strainOf(entry, entry.centre, ruleset).level).toBe(0);
    }
  });

  it("gives every structure real strengths and real costs: none is a reward or a punishment", () => {
    // Which way is better for each effect: 1 when more is better, -1 when less is.
    const better: Partial<Record<keyof StructureEffects, 1 | -1>> = {
      foodOutput: 1,
      reserveCap: 1,
      discovery: 1,
      goldPay: 1,
      goldPerLevel: 1,
      stabilityRecovery: 1,
      stabilityLoss: -1,
      starvationToll: -1,
      disasterToll: -1,
      levelOutput: 1,
      skillProtection: 1,
      unskilledExposure: -1,
      bandWidth: 1,
    };
    for (const entry of STRUCTURES) {
      const effects = structureEffects(entry);
      let gains = 0;
      let losses = 0;
      for (const [key, way] of Object.entries(better) as [keyof StructureEffects, 1 | -1][]) {
        const delta = ((effects[key] as number) - (NEUTRAL_EFFECTS[key] as number)) * way;
        if (delta > 0) gains++;
        if (delta < 0) losses++;
      }
      if (effects.strainsWithSize || effects.needsTurnout || effects.ruler) losses++;
      expect(gains, `${entry.id} strengths`).toBeGreaterThan(0);
      expect(losses, `${entry.id} costs`).toBeGreaterThan(0);
      expect(entry.strengths.length, `${entry.id} strengths text`).toBeGreaterThan(0);
      expect(entry.costs.length, `${entry.id} costs text`).toBeGreaterThan(0);
    }
  });

  it("describes structures in plain terms, with no praise or blame", () => {
    const loaded =
      /\b(good|bad|evil|fair|unfair|just|unjust|greed|oppress|tyrann|freedom-loving|woke|corrupt)/i;
    for (const entry of STRUCTURES) {
      for (const line of [entry.name, ...entry.strengths, ...entry.costs]) {
        expect(line, entry.id).not.toMatch(loaded);
      }
    }
  });

  it("is accepted by the ruleset's own schema", () => {
    expect(rulesetSchema.safeParse(RULESET_DEFAULTS).success).toBe(true);
  });
});

describe("signals", () => {
  it("push neither way at neutral, and equally hard at both ends", () => {
    expect(signalPush(0.4, 0.4)).toBe(0);
    expect(signalPush(0, 0.4)).toBe(-1);
    expect(signalPush(1, 0.4)).toBe(1);
    expect(signalPush(0.2, 0.4)).toBeCloseTo(-0.5);
    expect(signalPush(0.7, 0.4)).toBeCloseTo(0.5);
  });

  it("every scale has signals pushing toward each of its ends", () => {
    for (const scale of SCALE_IDS) {
      const sides = Object.values(SIGNAL_TARGETS)
        .filter((target) => target.scale === scale)
        .map((target) => target.side);
      expect(sides, scale).toContain(1);
      expect(sides, scale).toContain(-1);
    }
  });

  it("reads who holds the gold: a few holding most of it concentrates power", () => {
    const even = world(
      crowd(20, () => ({ gold: 10 })),
      { era: 2 },
    );
    const hoarded = world(
      crowd(20, (index) => ({ gold: index < 2 ? 500 : 1 })),
      { era: 2 },
    );
    const push = (state: YearState) =>
      readSignals({ ...state, skills: SKILL_CATALOGUE }, ruleset).find(
        (reading) => reading.id === "goldTopShare",
      )!;
    expect(push(even).value).toBeCloseTo(0.1);
    expect(push(even).push).toBeLessThan(0);
    expect(push(hoarded).value).toBeGreaterThan(0.9);
    expect(push(hoarded).push).toBeGreaterThan(0);
  });

  it("leaves out what cannot be read: no gold, no project, no dilemma, nobody submitting", () => {
    const stoneAge = { ...world(crowd(10)), skills: SKILL_CATALOGUE };
    const ids = readSignals(stoneAge, ruleset).map((reading) => reading.id);
    expect(ids).not.toContain("goldTopShare");
    expect(ids).not.toContain("building");
    expect(ids).not.toContain("commonGood");
    expect(ids).not.toContain("hoarding");
    expect(ids).toContain("resting");

    const silent = world(crowd(10, () => ({ submitted: false })));
    const silentIds = readSignals(silent, ruleset).map((reading) => reading.id);
    expect(silentIds).not.toContain("resting");
    expect(silentIds).not.toContain("roaming");
  });

  it("counts only chosen actions: a default played for a missed turn steers nothing", () => {
    const state = world([
      ...crowd(5, () => ({ action: "rest" })),
      ...crowd(5, () => ({ action: "work", submitted: false }), 6),
    ]);
    const resting = readSignals(state, ruleset).find((reading) => reading.id === "resting")!;
    expect(resting.value).toBe(1);
  });

  it("reads building only when a project is open, and dilemma answers for the common good", () => {
    const base = world(
      crowd(10, (index) => ({ action: index < 5 ? "build" : "work", dilemmaAnswer: "a" })),
      { era: 2 },
    );
    const open: YearState = {
      ...base,
      projects: { open: 1 },
      dilemma: { commonGood: "a", carried: "a" },
    };
    const read = (id: string) => readSignals(open, ruleset).find((reading) => reading.id === id)!;
    expect(read("building").value).toBe(0.5);
    expect(read("commonGood").value).toBe(1);
    expect(read("commonGood").push).toBe(1);
  });

  it("publishes what people hold, never a share of who did what", () => {
    const state = scales({
      ...world(
        crowd(10, (index) => ({ gold: index, action: index < 4 ? "rest" : "explore" })),
        { era: 3, politics: at("chiefdom") },
      ),
      skills: SKILL_CATALOGUE,
      projects: { open: 1 },
    });
    const published = summaryOf(state).signals;
    expect(published.map((signal) => signal.id)).toContain("goldTopShare");
    for (const signal of published) {
      expect(Object.keys(signal).sort()).toEqual(["id", "value"]);
      expect(["resting", "roaming", "learning", "building", "commonGood"]).not.toContain(signal.id);
    }
  });
});

describe("the scales", () => {
  it("move a share of the way toward what people did, never past the ends", () => {
    const tribal = structure("tribal_council");
    const politics = at("tribal_council");
    const targets: Scales = { power: 1, economy: 1, rule: 1 };
    const quiet = tuned((p) => {
      p.driftPerYear = 0;
    });
    const next = moveScales(politics, tribal, targets, { turnout: 1, living: 10 }, quiet);
    for (const scale of SCALE_IDS) {
      const before = politics.scales[scale];
      expect(next[scale]).toBeCloseTo(before + rules.inertia * (1 - before));
    }
    let far = politics.scales;
    for (let year = 0; year < 500; year++) {
      far = moveScales({ scales: far }, tribal, targets, { turnout: 0, living: 1000 }, ruleset);
    }
    for (const scale of SCALE_IDS) expect(far[scale]).toBeLessThanOrEqual(1);
  });

  it("drift further the fewer turn up", () => {
    const oligarchy = structure("aristocratic_oligarchy");
    const politics = at("aristocratic_oligarchy");
    const targets = { ...oligarchy.centre };
    const full = moveScales(politics, oligarchy, targets, { turnout: 1, living: 100 }, ruleset);
    const half = moveScales(politics, oligarchy, targets, { turnout: 0.5, living: 100 }, ruleset);
    expect(full.power - politics.scales.power).toBeCloseTo(rules.driftPerYear);
    expect(half.power - politics.scales.power).toBeGreaterThan(full.power - politics.scales.power);
  });

  it("are pulled back by the structure's own position, so behaviour must clearly point elsewhere", () => {
    const monarchy = structure("monarchy");
    expect(scaleTargets([], monarchy, ruleset)).toEqual(monarchy.centre);
    const target = scaleTargets([{ id: "resting", value: 1, push: -1 }], monarchy, ruleset);
    expect(target.economy).toBeLessThan(monarchy.centre.economy);
    expect(target.economy).toBeGreaterThan(-1);
  });

  it("do not move when there are too few people to mean anything", () => {
    const state = world(
      crowd(1, () => ({ action: "rest" })),
      { politics: at("tribal_council") },
    );
    expect(scales(state).world.politics!.scales).toEqual(structure("tribal_council").centre);
  });

  it("record turnout, and publish the structure, the scales and the strain", () => {
    const state = world(
      crowd(10, (index) => ({ submitted: index < 7 })),
      { politics: at("tribal_council") },
    );
    const after = scales(state);
    expect(after.world.politics!.turnout).toBe(0.7);
    const summary = summaryOf(after);
    expect(summary.structure).toEqual({
      id: "tribal_council",
      name: "Tribal council",
      sinceYear: 1,
    });
    expect(summary.turnout).toBe(0.7);
    expect(summary.strain).toEqual({ level: "none", cause: null });
    expect(summary.change).toBeNull();
    expect(JSON.stringify(summary)).not.toMatch(/chance|roll|characterId|lineageId/);
  });

  it("change nothing at all in a world with no politics", () => {
    const state = world(crowd(10));
    expect(scales(state)).toBe(state);
    expect(change(state)).toBe(state);
  });
});

describe("strain", () => {
  it("counts both ends of a scale the same", () => {
    // A structure in the middle of every scale, so both directions have the same room.
    const middle = { ...structure("monarchy"), centre: { power: 0, economy: 0, rule: 0 } };
    for (const scale of SCALE_IDS) {
      for (const step of [0.5, 0.7, 0.8, 0.9, 1]) {
        const up = strainOf(middle, { ...middle.centre, [scale]: step }, ruleset);
        const down = strainOf(middle, { ...middle.centre, [scale]: -step }, ruleset);
        expect(up.level, `${scale} ${step}`).toBe(down.level);
        expect((up.cause?.side ?? 0) + (down.cause?.side ?? 0)).toBe(0);
      }
    }
    expect(strainOf(middle, { power: 0.9, economy: 0, rule: 0 }, ruleset).level).toBeGreaterThan(0);
  });

  it("builds at either end of any scale, whatever the structure", () => {
    for (const side of [1, -1] as const) {
      for (const scale of SCALE_IDS) {
        const strain = strainOf(
          structure("mixed_democracy"),
          { power: 0, economy: 0, rule: 0, [scale]: side },
          ruleset,
        );
        expect(strain.level).toBe(1);
        expect(strain.cause).toEqual({ scale, side });
      }
    }
  });

  it("does not exist in the Stone Age: there is nowhere else to go", () => {
    const extreme = { power: 1, economy: -1, rule: 1 };
    const state = world(crowd(10), { era: 1, politics: at("tribal_council", { scales: extreme }) });
    const after = scales(state);
    expect(after.world.politics!.strain).toBe(0);
    expect(summaryOf(after).strain.level).toBe("none");
    for (let seed = 1; seed <= 200; seed++) {
      const tried = change({ ...after, world: { ...after.world, seed } });
      expect(tried.world.politics!.structureId).toBe("tribal_council");
      expect(livingCharacters(tried)).toHaveLength(10);
    }
  });

  it("falls on a structure the age has left behind", () => {
    const tribal = structure("tribal_council");
    expect(strainOf(tribal, tribal.centre, ruleset, 2).level).toBe(0);
    expect(strainOf(tribal, tribal.centre, ruleset, 5).level).toBe(rules.outdatedStrain);
  });

  it("slows stability's recovery", () => {
    const calm = world(crowd(10), { era: 3, politics: at("monarchy") });
    const strained = world(crowd(10), { era: 3, politics: at("monarchy", { strain: 1 }) });
    expect(politicalEffects(calm, ruleset).recoveryFactor).toBe(1);
    expect(politicalEffects(strained, ruleset).recoveryFactor).toBe(1 - rules.strainRecoveryWeight);
  });
});

describe("a gentle drift", () => {
  it("moves a society into the structure it has grown nearest to, and nobody dies", () => {
    const chiefdom = structure("chiefdom");
    const state = world(crowd(30), {
      era: 2,
      stability: 80,
      politics: at("tribal_council", { scales: { ...chiefdom.centre } }),
    });
    const after = change(state);
    expect(after.world.politics!.structureId).toBe("chiefdom");
    expect(after.world.politics!.sinceYear).toBe(state.world.year);
    expect(livingCharacters(after)).toHaveLength(30);
    expect(after.world.stability).toBe(80 - rules.gentleStabilityCost);
    const recorded = summaryOf(after).change as PoliticalChange;
    expect(recorded.kind).toBe("drift");
    expect(recorded.from.id).toBe("tribal_council");
    expect(recorded.to.id).toBe("chiefdom");
    expect(recorded.outcome).toBeUndefined();
  });

  it("needs a clear margin, so a society on a boundary does not flicker", () => {
    const tribal = structure("tribal_council");
    const chiefdom = structure("chiefdom");
    const midway = {} as Scales;
    for (const scale of SCALE_IDS)
      midway[scale] = (tribal.centre[scale] + chiefdom.centre[scale]) / 2;
    expect(gentleDrift(tribal, midway, 2, ruleset)).toBeNull();
    expect(gentleDrift(chiefdom, midway, 2, ruleset)).toBeNull();
  });

  it("never enters a structure before its era, or one the age has left behind", () => {
    const monarchy = structure("monarchy");
    expect(gentleDrift(structure("chiefdom"), monarchy.centre, 2, ruleset)).toBeNull();
    expect(gentleDrift(structure("chiefdom"), monarchy.centre, 3, ruleset)?.id).toBe("monarchy");
    const tribal = structure("tribal_council");
    expect(gentleDrift(structure("republic"), tribal.centre, 8, ruleset)?.id).not.toBe(
      "tribal_council",
    );
  });
});

describe("a break", () => {
  /** A ruleset in which a strained structure always breaks, and luck plays no part. */
  const certain = tuned((p) => {
    p.snap.baseChance = 1;
    p.snap.maxChance = 1;
    p.severity.luckShare = 0;
  });
  const strainedMonarchy = (overrides: Partial<YearState["world"]> = {}, people = 200) => {
    const far = { power: 1, economy: 0, rule: 0.45 };
    return {
      ...world(crowd(people), {
        era: 5,
        politics: at("monarchy", { scales: far, strain: 1, strainYears: 30 }),
        ...overrides,
      }),
      skills: SKILL_CATALOGUE,
    };
  };

  it("never happens to a structure that fits its society", () => {
    expect(snapChance(0, ruleset)).toBe(0);
    for (let seed = 1; seed <= 300; seed++) {
      const state = world(crowd(20), { era: 5, seed, politics: at("monarchy") });
      expect(change(state).world.politics!.structureId).toBe("monarchy");
    }
  });

  it("is likelier the further past its limits the structure is, up to a ceiling", () => {
    expect(snapChance(0.2, ruleset)).toBeLessThan(snapChance(0.8, ruleset));
    expect(snapChance(1, ruleset)).toBeLessThanOrEqual(rules.snap.maxChance);
    expect(decideChange(at("monarchy"), { era: 5, breaksDraw: 0 }, ruleset).kind).toBe("none");
  });

  it("is peaceful in a calm, fed, unarmed society: the structure changes and nobody dies", () => {
    const fed = strainedMonarchy({ stability: 100 });
    const state = {
      ...fed,
      world: { ...fed.world, politics: { ...fed.world.politics!, strainYears: 1 } },
      regions: fed.regions.map((region) => ({ ...region, foodReserve: 1000 })),
    };
    const after = change(state, certain);
    const recorded = summaryOf(after).change!;
    expect(recorded.kind).toBe("snap");
    expect(recorded.outcome).toBe("peaceful");
    expect(recorded.deaths).toBe(0);
    expect(livingCharacters(after)).toHaveLength(200);
    expect(after.world.politics!.structureId).not.toBe("monarchy");
    expect(after.world.stability).toBe(100 - rules.outcomes.peaceful.stabilityCost);
    expect(after.world.outputPenaltyUntilYear).toBeNull();
  });

  it("is a collapse when hunger, long pressure, low stability and weapons come together", () => {
    const armed = strainedMonarchy({ stability: 0, lastCataclysmYear: 48 });
    const state: YearState = {
      ...armed,
      characters: armed.characters.map((character) => ({
        ...character,
        skillId: "warfare",
        skillLevel: 1,
        submitted: false,
      })),
      world: { ...armed.world, politics: { ...armed.world.politics!, turnout: 0 } },
      summary: { tally: { food: { shortfall: 200 } } },
    };
    const after = change(state, certain);
    const recorded = summaryOf(after).change!;
    expect(recorded.outcome).toBe("collapse");
    expect(recorded.worsenedBy).toEqual(
      expect.arrayContaining(["hunger", "pressure", "instability", "weapons", "timing"]),
    );
    const { tollMin, tollMax, outputMultiplier, effectYears } = rules.outcomes.collapse;
    expect(recorded.toll).toBeGreaterThanOrEqual(tollMin);
    expect(recorded.toll).toBeLessThanOrEqual(tollMax);
    expect(recorded.deaths).toBeGreaterThan(200 * tollMin * 0.6);
    expect(recorded.deaths).toBeLessThan(200 * tollMax * 1.4);
    const dead = after.characters.filter((character) => !character.alive);
    expect(dead).toHaveLength(recorded.deaths!);
    expect(new Set(dead.map((character) => character.causeOfDeath))).toEqual(new Set(["collapse"]));
    // A monarchy's collapse lands in a chiefdom until feudalism exists.
    expect(after.world.politics!.structureId).toBe("chiefdom");
    expect(after.world.outputMultiplier).toBe(outputMultiplier);
    expect(after.world.outputPenaltyUntilYear).toBe(state.world.year + effectYears);
    expect(after.world.stability).toBe(0);
  });

  it("lands where the other scales point, so the same crisis ends differently", () => {
    const oligarchy = structure("aristocratic_oligarchy");
    const collective = snapLanding(oligarchy, { power: 1, economy: 0.8, rule: 0 }, 8, false);
    const ordered = snapLanding(oligarchy, { power: 0.4, economy: 0.5, rule: 0.9 }, 8, false);
    const free = snapLanding(oligarchy, { power: -0.2, economy: 0, rule: -0.8 }, 8, false);
    expect(collective.id).toBe("socialism");
    expect(ordered.id).toBe("nationalist_state");
    expect(free.id).toBe("republic");
  });

  it("never lands in the structure that just broke when the era offers anything else", () => {
    for (const entry of STRUCTURES) {
      for (let era = Math.max(entry.fromEra, 2); era <= 11; era++) {
        expect(snapLanding(entry, entry.centre, era, false).id, `${entry.id} era ${era}`).not.toBe(
          entry.id,
        );
      }
    }
  });

  it("moves the scales most of the way to what replaced the old structure", () => {
    const state = strainedMonarchy();
    const after = change(state, certain);
    const landing = structure(after.world.politics!.structureId);
    const before = state.world.politics!.scales;
    for (const scale of SCALE_IDS) {
      expect(after.world.politics!.scales[scale]).toBeCloseTo(
        before[scale] + rules.snap.resetShare * (landing.centre[scale] - before[scale]),
      );
    }
    expect(after.world.politics!.strainYears).toBe(0);
  });

  it("is decided by the state of the society, never by which structure is breaking", () => {
    const base = strainedMonarchy({ stability: 40 });
    const scored = STRUCTURES.map((entry) =>
      severityScore(
        severityFactors(
          base,
          { ...base.world.politics!, structureId: entry.id } as PoliticsState,
          ruleset,
        ),
        ruleset,
      ),
    );
    expect(new Set(scored).size).toBe(1);
    // And not by which way the society was swinging.
    const swung = (power: number) =>
      severityScore(
        severityFactors(
          base,
          { ...base.world.politics!, scales: { power, economy: 0, rule: 0 } } as PoliticsState,
          ruleset,
        ),
        ruleset,
      );
    expect(swung(1)).toBe(swung(-1));
  });

  it("is worse with hunger, pressure, instability, weapons and bad timing; milder with institutions and turnout", () => {
    const none: SeverityFactors = {
      hunger: 0,
      pressure: 0,
      instability: 0,
      weapons: 0,
      timing: 0,
      institutions: 0,
      turnout: 0,
    };
    const base = severityScore({ ...none, hunger: 0.5, instability: 0.5 }, ruleset);
    for (const key of ["hunger", "pressure", "instability", "weapons", "timing"] as const) {
      expect(
        severityScore({ ...none, hunger: 0.5, instability: 0.5, [key]: 1 }, ruleset),
      ).toBeGreaterThan(base);
    }
    for (const key of ["institutions", "turnout"] as const) {
      expect(
        severityScore({ ...none, hunger: 0.5, instability: 0.5, [key]: 1 }, ruleset),
      ).toBeLessThan(base);
    }
    expect(severityScore(none, ruleset)).toBe(0);
  });

  it("needs several things to go wrong at once to be a collapse", () => {
    const one: SeverityFactors = {
      hunger: 1,
      pressure: 0,
      instability: 0,
      weapons: 0,
      timing: 0,
      institutions: 0,
      turnout: 0,
    };
    // One thing fully wrong, with the worst luck there is, is still not a collapse.
    expect(snapOutcome(severityScore(one, ruleset), 1, ruleset)).not.toBe("collapse");
    const all = { ...one, pressure: 1, instability: 1, weapons: 1, timing: 1 };
    expect(snapOutcome(severityScore(all, ruleset), 0.9, ruleset)).toBe("collapse");
    expect(snapOutcome(0, 0, ruleset)).toBe("peaceful");
  });

  it("counts law and administration as institutions, and warfare as weapons", () => {
    expect(INSTITUTION_SKILLS).toEqual(expect.arrayContaining(["law", "administration"]));
    const base = strainedMonarchy();
    const holding = (skillId: string): YearState => ({
      ...base,
      characters: base.characters.map((character) => ({ ...character, skillId, skillLevel: 1 })),
    });
    const politics = base.world.politics!;
    expect(severityFactors(holding("law"), politics, ruleset).institutions).toBe(1);
    expect(severityFactors(holding("law"), politics, ruleset).weapons).toBe(0);
    expect(severityFactors(holding("warfare"), politics, ruleset).weapons).toBe(1);
  });

  it("counts a full granary as no hunger, and an empty one as some", () => {
    const base = strainedMonarchy();
    const stored = (reserve: number) =>
      severityFactors(
        { ...base, regions: base.regions.map((region) => ({ ...region, foodReserve: reserve })) },
        base.world.politics!,
        ruleset,
      ).hunger;
    expect(stored(1000)).toBe(0);
    expect(stored(0)).toBe(rules.severity.thinStoreWeight);
  });

  it("stays under the year's cap with everything else that killed", () => {
    const state = world([
      ...crowd(60, () => ({ alive: false, causeOfDeath: "attrition" })),
      ...crowd(40, () => ({}), 61),
    ]);
    // 60 of 100 are dead already; the cap leaves room for 15 more, of the 40 living.
    expect(tollWithinCap(0.7, state, ruleset)).toBeCloseTo(15 / 40);
    expect(tollWithinCap(0.1, state, ruleset)).toBe(0.1);
    const full = world([
      ...crowd(80, () => ({ alive: false, causeOfDeath: "attrition" })),
      ...crowd(20, () => ({}), 81),
    ]);
    expect(tollWithinCap(0.7, full, ruleset)).toBe(0);
  });

  it("does not start or use up the lockout after a cataclysm", () => {
    const state = strainedMonarchy({ lastCataclysmYear: 49 });
    const after = change(state, certain);
    expect(summaryOf(after).change?.kind).toBe("snap");
    expect(after.world.lastCataclysmYear).toBe(49);
  });

  it("keeps the worse of two output penalties when a cataclysm's is still running", () => {
    const state = strainedMonarchy({
      stability: 0,
      outputMultiplier: 0.5,
      outputPenaltyUntilYear: 51,
    });
    const hungry = { ...state, summary: { tally: { food: { shortfall: 200 } } } };
    const after = change(hungry, certain);
    expect(summaryOf(after).change?.outcome).not.toBe("peaceful");
    expect(after.world.outputMultiplier).toBe(0.5);
    expect(after.world.outputPenaltyUntilYear).toBeGreaterThan(51);
  });

  it("publishes what happened and why, with no chance, roll or name", () => {
    const after = change(strainedMonarchy({ stability: 30 }), certain);
    const text = JSON.stringify(summaryOf(after));
    expect(text).not.toMatch(/chance|roll|score|characterId|lineageId/);
    expect(summaryOf(after).change?.cause).toEqual({ scale: "power", side: 1 });
  });

  it("replays exactly from the same seed", () => {
    const state = strainedMonarchy({ stability: 20, seed: 4242 });
    expect(change(state, certain)).toEqual(change(state, certain));
  });
});

describe("what a structure changes", () => {
  const inStructure = (id: string, people = 20, era = 8) =>
    ({
      ...world(crowd(people), { era, politics: at(id) }, [people * 2]),
      skills: SKILL_CATALOGUE,
    }) satisfies YearState;
  const food = (state: YearState) =>
    tally.run(state, stepContext(state.world, "tally", ruleset)).summary.tally as {
      food: { produced: number; reserve: number };
      stability: { changes: { recovery: number; hunger: number } };
    };

  it("changes nothing without politics", () => {
    const plain = world(crowd(20), { era: 8 }, [100]);
    expect(politicalEffects(plain, ruleset)).toMatchObject({ ...NEUTRAL_EFFECTS });
    expect(politicalEffects(plain, ruleset).foodFactor).toBe(1);
    expect(politicalEffects(plain, ruleset).recoveryFactor).toBe(1);
  });

  it("food: a free market grows more, feudalism less", () => {
    const base = inStructure("mixed_democracy");
    const plain = food({ ...base, world: { ...base.world, politics: null } }).food.produced;
    expect(plain).toBeGreaterThan(0);
    expect(food(inStructure("free_market")).food.produced).toBeCloseTo(plain * 1.15);
    expect(food(inStructure("feudalism")).food.produced).toBeCloseTo(plain * 0.9);
  });

  it("stores: a chiefdom keeps more, a free market less", () => {
    const big = (id: string) =>
      food({
        ...inStructure(id),
        regions: [{ ...inStructure(id).regions[0]!, foodReserve: 10_000 }],
      }).food.reserve;
    const cap = 20 * ruleset.stoneAge.foodPerPerson * ruleset.stoneAge.reserveCapYears;
    expect(big("chiefdom")).toBeCloseTo(cap * 1.5);
    expect(big("free_market")).toBeCloseTo(cap * 0.7);
  });

  it("stability: a republic recovers faster; a free market loses more to hunger", () => {
    const calm = (id: string) =>
      food({ ...inStructure(id), world: { ...inStructure(id).world, stability: 50 } });
    expect(calm("republic").stability.changes.recovery).toBe(
      ruleset.stability.recoveryPerYear * 1.5,
    );
    const starving = (id: string) =>
      food({
        ...inStructure(id),
        regions: [{ ...inStructure(id).regions[0]!, foodReserve: 0 }],
        characters: crowd(20, () => ({ action: "rest" })),
      });
    expect(starving("free_market").stability.changes.hunger).toBeLessThan(
      starving("feudalism").stability.changes.hunger,
    );
  });

  it("a tribal council recovers quickly while small, and more slowly as it grows", () => {
    const small = politicalEffects(inStructure("tribal_council", 50, 1), ruleset).recoveryFactor;
    const large = politicalEffects(inStructure("tribal_council", 225, 1), ruleset).recoveryFactor;
    const huge = politicalEffects(inStructure("tribal_council", 900, 1), ruleset).recoveryFactor;
    expect(small).toBe(1.5);
    expect(large).toBeCloseTo(1.5 * 0.5);
    expect(huge).toBeCloseTo(1.5 * rules.sizeRecoveryFloor);
  });

  it("a mixed-economy democracy recovers only as far as people turn up", () => {
    const state = inStructure("mixed_democracy");
    const half = {
      ...state,
      world: { ...state.world, politics: at("mixed_democracy", { turnout: 0.5 }) },
    };
    expect(politicalEffects(half, ruleset).recoveryFactor).toBe(0.5);
  });

  it("a ruler is rolled each generation and moves output", () => {
    const state = inStructure("monarchy");
    const first = scales(state);
    const ruler = first.world.politics!.ruler!;
    expect(ruler.quality).toBeGreaterThanOrEqual(rules.ruler.outputMin);
    expect(ruler.quality).toBeLessThanOrEqual(rules.ruler.outputMax);
    expect(politicalEffects(first, ruleset).foodFactor).toBe(ruler.quality);
    // The same ruler until the generation is over.
    const later = scales({ ...first, world: { ...first.world, year: state.world.year + 5 } });
    expect(later.world.politics!.ruler).toEqual(ruler);
    const next = scales({
      ...first,
      world: { ...first.world, year: state.world.year + rules.ruler.generationYears },
    });
    expect(next.world.politics!.ruler!.sinceYear).toBe(
      state.world.year + rules.ruler.generationYears,
    );
    // A structure with no ruler has none.
    expect(scales(inStructure("republic")).world.politics!.ruler).toBeNull();
  });

  it("hunger: planned economies lose fewer, and share the loss more evenly", () => {
    const hungry = (id: string): YearState => ({
      ...inStructure(id, 400),
      summary: { tally: { food: { shortfall: 400 } }, births: { shortfall: 400 } },
    });
    const deaths = (id: string) => {
      const state = hungry(id);
      const after = starvation.run(state, stepContext(state.world, "starvation", ruleset));
      return (after.summary.starvation as { toll: number }).toll;
    };
    const plain = deaths("republic");
    if (plain > 0) expect(deaths("socialism")).toBeCloseTo(plain * 0.7);
  });

  it("disasters: feudalism takes fewer, corporatism more", () => {
    const toll = (id: string) => {
      const state = inStructure(id, 100, 10);
      const after = strike(
        state,
        {
          tier: "major",
          type: { id: "great_flood", name: "Great flood", tiers: ["major"] },
          toll: 0.2,
          effectYears: 2,
          outputMultiplier: 0.65,
        },
        ruleset,
        (key) => rngFor(1, 1, String(key)),
      );
      return (after.summary.cataclysm as { toll: number }).toll;
    };
    expect(toll("feudalism")).toBeCloseTo(0.2 * 0.8);
    expect(toll("corporatism")).toBeCloseTo(0.2 * 1.15);
    expect(toll("republic")).toBeCloseTo(0.2 * 1.1);
  });

  it("the unskilled are more exposed in an oligarchy and a free market", () => {
    const exposure = (id: string) => survivalInputs(inStructure(id), ruleset)[0]!.exposure ?? 1;
    expect(exposure("aristocratic_oligarchy")).toBe(1.25);
    expect(exposure("free_market")).toBe(1.3);
    expect(exposure("republic")).toBe(1);
  });

  it("gold: pay is scaled and stays whole", () => {
    const entries = [
      { characterId: 1, amount: 1, reason: "daily" as const },
      { characterId: 1, amount: 10, reason: "discovery" as const },
    ];
    let total = 0;
    for (let seed = 0; seed < 4000; seed++) {
      const scaled = scalePay(entries, 1.25, rngFor(seed, 1, "pay"));
      const daily = scaled.find((entry) => entry.reason === "daily")!;
      expect(Number.isInteger(daily.amount)).toBe(true);
      expect(scaled.find((entry) => entry.reason === "discovery")!.amount).toBe(10);
      total += daily.amount;
    }
    expect(total / 4000).toBeCloseTo(1.25, 1);
    // Pay scaled to nothing leaves no entry: an entry is never 0.
    expect(scalePay([entries[0]!], 0, rngFor(1, 1, "pay"))).toEqual([]);
  });

  it("gold: a free market pays more than a planned economy over many years", () => {
    const paid = (id: string) => {
      let total = 0;
      for (let year = 1; year <= 200; year++) {
        const state = { ...inStructure(id, 20), world: { ...inStructure(id, 20).world, year } };
        const after = payGold.run(state, stepContext(state.world, "payGold", ruleset));
        total += (after.summary.gold as { total: number }).total;
      }
      return total;
    };
    expect(paid("free_market")).toBeGreaterThan(paid("republic"));
    expect(paid("republic")).toBeGreaterThan(paid("socialism"));
  });

  it("safe bands: wider in a planned economy, narrower under corporatism", () => {
    const farming = SKILL_CATALOGUE.find((skill) => skill.id === "farming")!;
    const [wide] = withBandWidth([farming], 1.25);
    const [narrow] = withBandWidth([farming], 0.75);
    expect(wide!.safeBandMax).toBeCloseTo(farming.safeBandMax * 1.25);
    expect(wide!.safeBandMin).toBeCloseTo(farming.safeBandMin / 1.25);
    expect(narrow!.safeBandMax).toBeCloseTo(farming.safeBandMax * 0.75);
    expect(withBandWidth(SKILL_CATALOGUE, 1)).toBe(SKILL_CATALOGUE);
    const characters = crowd(10, (index) => ({
      skillId: index < 7 ? "farming" : null,
      skillLevel: 1,
    }));
    const status = (skills: typeof SKILL_CATALOGUE) =>
      computeAdoptionShares(characters, skills, 8).find((entry) => entry.skillId === "farming")!
        .status;
    expect(status(SKILL_CATALOGUE)).toBe("above");
    expect(status(withBandWidth(SKILL_CATALOGUE, 1.25))).toBe("inside");
  });
});

describe("the whole year", () => {
  it("leaves a Stone Age world's deaths alone: politics can only change what it says it does", () => {
    const plain = world(crowd(30), {}, [200]);
    const withPolitics = world(crowd(30), { politics: at("tribal_council") }, [200]);
    const run = (state: YearState) => {
      const tallied = tally.run(state, stepContext(state.world, "tally", ruleset));
      const scaled = politicalScales.run(
        tallied,
        stepContext(state.world, "politicalScales", ruleset),
      );
      const struck = cataclysm.run(scaled, stepContext(state.world, "cataclysm", ruleset));
      return politicalChange.run(struck, stepContext(state.world, "politicalChange", ruleset));
    };
    expect(livingCharacters(run(withPolitics))).toHaveLength(livingCharacters(run(plain)).length);
    expect(run(withPolitics).world.politics!.structureId).toBe("tribal_council");
  });
});

describe("balance: no structure is favoured", () => {
  const WORLDS = 120;
  const YEARS = 560;
  const worlds = Array.from({ length: WORLDS }, (_, index) =>
    simulatePolitics({ seed: index + 1, years: YEARS, ruleset }),
  );
  const totals = totalPolitics(worlds);

  it("every structure is reached", () => {
    for (const entry of STRUCTURES) expect(totals.years[entry.id], entry.id).toBeGreaterThan(0);
  });

  it("once every structure exists, none holds far more or far less of the years than the rest", () => {
    const late: Record<string, number> = {};
    let all = 0;
    for (const history of worlds) {
      for (const entry of history) {
        if (entry.era < 10) continue;
        late[entry.structureId] = (late[entry.structureId] ?? 0) + 1;
        all++;
      }
    }
    const open = STRUCTURES.filter((entry) => entry.untilEra === undefined);
    for (const entry of open) {
      const share = (late[entry.id] ?? 0) / all;
      // Ten structures: an even split is a tenth each.
      expect(share, `${entry.id} holds ${(share * 100).toFixed(1)}%`).toBeGreaterThan(0.03);
      expect(share, `${entry.id} holds ${(share * 100).toFixed(1)}%`).toBeLessThan(0.22);
    }
    // The structures the age has left behind are gone by then.
    expect(late.tribal_council ?? 0).toBe(0);
  });

  it("every structure is left in at least two directions", () => {
    for (const entry of STRUCTURES) {
      const ways = Object.keys(totals.leftTo[entry.id]!).filter((to) => to !== entry.id);
      expect(ways.length, `${entry.id} -> ${ways.join(", ")}`).toBeGreaterThanOrEqual(2);
    }
  });

  it("most breaks are mild, and a collapse is rare", () => {
    const sum = { peaceful: 0, unrest: 0, civil_war: 0, collapse: 0 };
    for (const entry of STRUCTURES) {
      for (const outcome of SNAP_OUTCOMES) sum[outcome] += totals.outcomes[entry.id]![outcome];
    }
    expect(totals.snaps).toBeGreaterThan(0);
    expect(sum.peaceful).toBeGreaterThan(sum.unrest);
    expect(sum.unrest).toBeGreaterThan(sum.civil_war);
    expect(sum.civil_war).toBeGreaterThan(sum.collapse);
    expect(sum.collapse / totals.snaps).toBeLessThan(0.05);
    expect(sum.collapse).toBeGreaterThan(0);
  });

  it("is as even-handed when every society leans the other way", () => {
    const mirrored = totalPolitics(
      Array.from({ length: WORLDS }, (_, index) =>
        simulatePolitics({ seed: index + 1, years: YEARS, mirror: true, ruleset }),
      ),
    );
    // The same rules, the opposite leanings: breaks are as common and as bad.
    const rate = (set: typeof totals) => set.snaps / (WORLDS * YEARS);
    expect(rate(mirrored) / rate(totals)).toBeGreaterThan(0.75);
    expect(rate(mirrored) / rate(totals)).toBeLessThan(1.33);
    for (const entry of STRUCTURES) expect(mirrored.years[entry.id], entry.id).toBeGreaterThan(0);
  });

  it("plays the same world from the same seed", () => {
    expect(simulatePolitics({ seed: 7, years: 120, ruleset })).toEqual(
      simulatePolitics({ seed: 7, years: 120, ruleset }),
    );
  });

  it("uses distances that tell structures apart", () => {
    for (const a of STRUCTURES) {
      for (const b of STRUCTURES) {
        // Only structures a society could be choosing between in the same era.
        const together =
          Math.max(a.fromEra, b.fromEra) <= Math.min(a.untilEra ?? 99, b.untilEra ?? 99);
        if (a.id < b.id && together) {
          expect(distance(a.centre, b.centre), `${a.id} ${b.id}`).toBeGreaterThan(0.4);
        }
      }
    }
  });

  it("advances the scales with no state at all: pure functions", () => {
    const politics = at("republic");
    const input = { readings: [], turnout: 1, living: 50, era: 5, year: 9, rulerDraw: 0.5 };
    expect(advanceScales(politics, input, ruleset)).toEqual(
      advanceScales(politics, input, ruleset),
    );
  });
});
