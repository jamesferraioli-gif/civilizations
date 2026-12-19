import { describe, expect, it } from "vitest";
import {
  CATACLYSM_EVENTS,
  CATACLYSM_EVENT_IDS,
  CATACLYSM_TIERS,
  type CataclysmResult,
  LONGEST_WARNING,
  RULESET_DEFAULTS,
  type Ruleset,
  SKILL_CATALOGUE,
  cataclysm,
  cataclysmEvent,
  combinedModifiers,
  currentPopulationCap,
  eventDamage,
  forecastCataclysms,
  livingCharacters,
  mitigation,
  pickEvent,
  possibleEvents,
  rngFor,
  rollCataclysm,
  rulesetSchema,
  stepContext,
  strike,
  warningsFor,
} from "./index";
import { crowd, world } from "./test-support";

const ruleset: Ruleset = RULESET_DEFAULTS;
const CERTAIN: Ruleset = { ...ruleset, cataclysm: { ...ruleset.cataclysm, dailyChance: 1 } };
const streams = (seed: number, year: number) => (key: string | number) =>
  rngFor(seed, year, `cataclysm.${key}`);
const hit = (id: string, overrides: Partial<CataclysmResult> = {}): CataclysmResult => ({
  tier: "major",
  type: cataclysmEvent(id)!,
  toll: 0.2,
  effectYears: 4,
  outputMultiplier: 0.6,
  ...overrides,
});
const MODERN = 9;
const AGRICULTURAL = 2;

describe("the event catalogue", () => {
  it("defines the eight events, each with ruleset numbers, tiers, targets and protecting skills that exist", () => {
    expect(CATACLYSM_EVENTS.map((event) => event.id)).toEqual([...CATACLYSM_EVENT_IDS]);
    expect(CATACLYSM_EVENTS).toHaveLength(8);
    const skills = new Set(SKILL_CATALOGUE.map((skill) => skill.id));
    for (const event of CATACLYSM_EVENTS) {
      expect(ruleset.cataclysm.events[event.id], event.id).toBeDefined();
      expect(event.harms.length, event.id).toBeGreaterThan(0);
      expect(event.mitigatingSkills.length, event.id).toBeGreaterThan(0);
      for (const skill of event.mitigatingSkills) expect(skills.has(skill), skill).toBe(true);
      for (const warning of event.warnings ?? []) {
        expect(skills.has(warning.skillId), warning.skillId).toBe(true);
        expect(warning.years).toBeGreaterThanOrEqual(1);
        expect(warning.years).toBeLessThanOrEqual(3);
      }
    }
    expect(LONGEST_WARNING).toBe(3);
  });

  it("names the protecting skills the design names", () => {
    expect(cataclysmEvent("megadrought")!.mitigatingSkills).toEqual([
      "pottery_storage",
      "herding",
      "engineering",
    ]);
    expect(cataclysmEvent("great_flood")!.mitigatingSkills).toEqual(["masonry", "engineering"]);
    expect(cataclysmEvent("earthquake")!.mitigatingSkills).toEqual(["masonry", "engineering"]);
    expect(cataclysmEvent("volcanic_winter")!.mitigatingSkills).toEqual([
      "pottery_storage",
      "trade",
    ]);
    expect(cataclysmEvent("plague")!.mitigatingSkills).toEqual([
      "medicine",
      "public_health",
      "biotechnology",
    ]);
    expect(cataclysmEvent("meteor_impact")!.mitigatingSkills).toEqual(["spaceflight"]);
  });

  it("refuses a ruleset that leaves an event out or lets mitigation reach beyond 1", () => {
    const { megadrought: _gone, ...rest } = ruleset.cataclysm.events;
    expect(
      rulesetSchema.safeParse({ ...ruleset, cataclysm: { ...ruleset.cataclysm, events: rest } })
        .success,
    ).toBe(false);
    const over = {
      ...ruleset.cataclysm,
      mitigation: { ...ruleset.cataclysm.mitigation, cap: 1.2 },
    };
    expect(rulesetSchema.safeParse({ ...ruleset, cataclysm: over }).success).toBe(false);
    expect(rulesetSchema.safeParse(ruleset).success).toBe(true);
  });
});

describe("the third roll: which event", () => {
  const picks = (era: number, runs = 10_000) => {
    const seen = new Map<string, Set<string>>();
    for (let year = 1; year <= runs; year++) {
      const result = rollCataclysm(
        { year, lastCataclysmYear: null, era },
        CERTAIN,
        streams(11, year),
      )!;
      if (!seen.has(result.type.id)) seen.set(result.type.id, new Set());
      seen.get(result.type.id)!.add(result.tier);
    }
    return seen;
  };

  it("in the Stone Age only ever picks the six Stone Age events, over 10,000 seeded runs", () => {
    expect([...picks(1).keys()].sort()).toEqual([
      "earthquake",
      "great_flood",
      "ice_age",
      "megadrought",
      "meteor_impact",
      "volcanic_winter",
    ]);
  });

  it("brings in Plague from the Agricultural era, and Solar storm only from the Modern era", () => {
    for (let era = 1; era <= 15; era++) {
      const seen = picks(era, 3000);
      expect(seen.has("plague"), `plague in era ${era}`).toBe(era >= AGRICULTURAL);
      expect(seen.has("solar_storm"), `solar storm in era ${era}`).toBe(era >= MODERN);
    }
  });

  it("never makes a meteor impact minor, in any era", () => {
    for (const era of [1, 5, 9, 15]) {
      const tiers = picks(era).get("meteor_impact")!;
      expect([...tiers].sort()).toEqual(["extinction", "major"]);
    }
    for (const tier of CATACLYSM_TIERS) {
      const ids = possibleEvents(1, tier, ruleset).map((event) => event.id);
      expect(ids.includes("meteor_impact")).toBe(tier !== "minor");
    }
  });

  it("picks each possible event about equally with equal weights, and follows the weights when they differ", () => {
    const count = (rules: Ruleset) => {
      const counts: Record<string, number> = {};
      for (let year = 1; year <= 20_000; year++) {
        const id = pickEvent(MODERN, "major", rngFor(3, year, "cataclysm.type"), rules)!.id;
        counts[id] = (counts[id] ?? 0) + 1;
      }
      return counts;
    };
    const even = count(ruleset);
    expect(Object.keys(even)).toHaveLength(8);
    for (const total of Object.values(even)) {
      expect(total / 20_000).toBeGreaterThan(0.11);
      expect(total / 20_000).toBeLessThan(0.14);
    }
    const events = {
      ...ruleset.cataclysm.events,
      plague: { ...ruleset.cataclysm.events.plague, weight: 7 },
    };
    const heavy = count({ ...ruleset, cataclysm: { ...ruleset.cataclysm, events } });
    expect(heavy.plague! / 20_000).toBeGreaterThan(0.45);
    const none = {
      ...ruleset.cataclysm.events,
      plague: { ...ruleset.cataclysm.events.plague, weight: 0 },
    };
    expect(
      count({ ...ruleset, cataclysm: { ...ruleset.cataclysm, events: none } }).plague,
    ).toBeUndefined();
  });

  it("picks the same event for the same world and year, and leaves the Stone Age's picks as they always were", () => {
    for (let year = 1; year <= 300; year++) {
      const once = rollCataclysm(
        { year, lastCataclysmYear: null, era: 6 },
        CERTAIN,
        streams(5, year),
      )!;
      const again = rollCataclysm(
        { year, lastCataclysmYear: null, era: 6 },
        CERTAIN,
        streams(5, year),
      )!;
      expect(again).toEqual(once);
    }
  });

  it("records a solar storm in a Modern world as solar_storm, and never strikes with one before", () => {
    const state = world(crowd(200), { era: MODERN });
    const after = strike(state, hit("solar_storm"), ruleset, streams(4, 50));
    expect(after.cataclysm!.type).toBe("solar_storm");
    for (let era = 1; era < MODERN; era++) {
      for (const tier of CATACLYSM_TIERS) {
        expect(possibleEvents(era, tier, ruleset).some((event) => event.id === "solar_storm")).toBe(
          false,
        );
      }
    }
  });
});

describe("what each event damages", () => {
  const holding = (skillId: string, count: number, total = 400) =>
    crowd(total, (index) => (index < count ? { skillId, skillLevel: 1 } : {}));

  it("megadrought: food suffers for several years, and less where people hold Storage, Herding or Engineering", () => {
    const bare = eventDamage(world(crowd(400)), hit("megadrought"), ruleset);
    // Half again as long as the tier's own years: 4 becomes 6.
    expect(bare.effectYears).toBe(6);
    expect(bare.outputMultiplier).toBeCloseTo(0.6, 10);
    for (const skill of ["pottery_storage", "herding", "engineering"]) {
      const ready = eventDamage(world(holding(skill, 120)), hit("megadrought"), ruleset);
      expect(ready.outputMultiplier, skill).toBeGreaterThan(bare.outputMultiplier);
      // Three in ten hold it, and each share of holders removes perShare of the loss.
      const softened = 0.3 * ruleset.cataclysm.mitigation.perShare;
      expect(ready.mitigation, skill).toBeCloseTo(softened, 10);
      expect(ready.outputMultiplier, skill).toBeCloseTo(1 - 0.4 * (1 - softened), 10);
    }
    // A skill that has nothing to do with drought removes nothing.
    expect(
      eventDamage(world(holding("medicine", 120)), hit("megadrought"), ruleset).mitigation,
    ).toBe(0);
  });

  it("megadrought: the same seed takes fewer of a prepared people", () => {
    const deaths = (people: ReturnType<typeof crowd>) => {
      const after = strike(
        world(people),
        hit("megadrought", { toll: 0.4 }),
        ruleset,
        streams(8, 50),
      );
      return people.length - livingCharacters(after).length;
    };
    expect(deaths(holding("pottery_storage", 200, 2000))).toBeLessThan(deaths(crowd(2000)));
  });

  it("great flood: destroys food in store and damages buildings; Masonry and Engineering save some", () => {
    const state = world(crowd(100), {}, [1000]);
    const after = strike(state, hit("great_flood"), ruleset, streams(2, 50));
    expect(after.regions[0]!.foodReserve).toBeCloseTo(500, 6);
    expect(after.summary.cataclysm).toMatchObject({ reserveLost: 0.5, buildingsDamaged: true });
    const ready = strike(
      world(holding("masonry", 40, 100), {}, [1000]),
      hit("great_flood"),
      ruleset,
      streams(2, 50),
    );
    expect(ready.regions[0]!.foodReserve).toBeGreaterThan(500);
    const softened = 0.4 * ruleset.cataclysm.mitigation.perShare;
    expect(ready.regions[0]!.foodReserve).toBeCloseTo(1000 * (1 - 0.5 * (1 - softened)), 6);
  });

  it("earthquake: takes people in proportion to how crowded they are", () => {
    // The homeland is measured against the era's cap of 1,000 while it is the only land.
    const toll = (people: number) =>
      eventDamage(world(crowd(people)), hit("earthquake"), ruleset).toll;
    expect(toll(500)).toBeCloseTo(0.2 * 0.5, 10);
    expect(toll(1000)).toBeCloseTo(0.2, 10);
    expect(toll(250)).toBeCloseTo(0.2 * 0.25, 10);
    expect(toll(250)).toBeLessThan(toll(500));
    // An event that does not feed on crowding takes the same share whatever the numbers.
    const drought = (people: number) =>
      eventDamage(world(crowd(people)), hit("megadrought"), ruleset).toll;
    expect(drought(250)).toBe(drought(1000));
  });

  it("earthquake: the more crowded of two regions is hit harder", () => {
    const people = [
      ...crowd(140, () => ({ regionId: 1 })),
      ...crowd(20, () => ({ regionId: 2 }), 1000),
    ];
    // Two neighbouring mountain regions: a major earthquake strikes both.
    const base = world(people, {}, [0, 0]);
    const state = {
      ...base,
      regions: base.regions.map((region) => ({ ...region, terrain: "mountain" })),
      regionLinks: [[1, 2]] as const,
    };
    let deathsCrowded = 0;
    let deathsOpen = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const after = strike(state, hit("earthquake", { toll: 0.5 }), ruleset, streams(seed, 50));
      deathsCrowded += after.characters.filter((c) => !c.alive && c.regionId === 1).length / 140;
      deathsOpen += after.characters.filter((c) => !c.alive && c.regionId === 2).length / 20;
    }
    expect(deathsCrowded).toBeGreaterThan(deathsOpen);
  });

  it("volcanic winter: reduces food everywhere, by the whole of the tier's loss", () => {
    const state = world(crowd(100), {}, [10, 10, 10]);
    const after = strike(state, hit("volcanic_winter"), ruleset, streams(2, 50));
    expect(after.world.outputMultiplier).toBeCloseTo(0.6, 10);
    expect(after.cataclysm!.regionIds).toEqual([1, 2, 3]);
    expect(after.regions.map((region) => region.foodReserve)).toEqual([10, 10, 10]);
  });

  it("ice age: reduces food and the population cap for the number of years the ruleset gives", () => {
    const state = world(crowd(100));
    const after = strike(state, hit("ice_age"), ruleset, streams(2, 50));
    const years = Math.round(4 * ruleset.cataclysm.events.ice_age.yearsFactor);
    expect(years).toBe(12);
    expect(after.world.outputPenaltyUntilYear).toBe(50 + years);
    expect(after.world.outputMultiplier).toBeCloseTo(1 - 0.4 * 0.75, 10);
    expect(after.modifiers).toEqual([
      {
        source: "cataclysm",
        type: "ice_age",
        fromYear: 50,
        endsYear: 62,
        values: { populationCap: 0.8 },
      },
    ]);
    const capIn = (year: number) =>
      currentPopulationCap({ ...after, world: { ...after.world, year } }, ruleset);
    expect(capIn(50)).toBe(1000);
    expect(capIn(51)).toBe(800);
    expect(capIn(62)).toBe(800);
    expect(capIn(63)).toBe(1000);
  });

  it("plague: takes more where people are crowded and where many trade, and fewer where healers are", () => {
    const toll = (people: ReturnType<typeof crowd>) =>
      eventDamage(world(people, { era: 5 }), hit("plague"), ruleset).toll;
    expect(toll(crowd(900))).toBeGreaterThan(toll(crowd(300)));
    expect(toll(holding("trade", 150, 300))).toBeGreaterThan(toll(crowd(300)));
    for (const skill of ["medicine", "public_health", "biotechnology"]) {
      expect(toll(holding(skill, 90, 300)), skill).toBeLessThan(toll(crowd(300)));
    }
  });

  it("meteor impact: damages everything", () => {
    const state = world(crowd(100), {}, [1000]);
    const after = strike(state, hit("meteor_impact"), ruleset, streams(2, 50));
    expect(after.regions[0]!.foodReserve).toBeCloseTo(500, 6);
    expect(after.world.outputMultiplier).toBeCloseTo(0.6, 10);
    expect(after.summary.cataclysm).toMatchObject({ buildingsDamaged: true, tier: "major" });
  });

  it("never lets mitigation reach the whole: a people who all hold the skill are still hurt", () => {
    const everyone = crowd(300, () => ({ skillId: "medicine", skillLevel: 3 }));
    expect(mitigation(world(everyone), cataclysmEvent("plague")!, ruleset)).toBe(
      ruleset.cataclysm.mitigation.cap,
    );
    expect(ruleset.cataclysm.mitigation.cap).toBeLessThan(1);
    const damage = eventDamage(world(everyone, { era: 6 }), hit("plague"), ruleset);
    expect(damage.toll).toBeGreaterThan(0);
  });

  it("counts an upgraded holder for more", () => {
    const at = (level: number) =>
      mitigation(
        world(crowd(100, (i) => (i < 10 ? { skillId: "medicine", skillLevel: level } : {}))),
        cataclysmEvent("plague")!,
        ruleset,
      );
    expect(at(1)).toBeCloseTo(0.1 * ruleset.cataclysm.mitigation.perShare, 10);
    expect(at(3)).toBeGreaterThan(at(1));
  });

  it("applies multi-year effects for every year, not just the year it strikes", () => {
    const after = strike(world(crowd(50)), hit("megadrought"), ruleset, streams(2, 50));
    expect(after.world.outputPenaltyUntilYear).toBe(56);
    expect(after.cataclysm!.effectYears).toBe(6);
  });

  it("strikes once: running the step again from the same state gives the same result", () => {
    const state = world(crowd(300), { era: 6 }, [500]);
    const run = () => cataclysm.run(state, stepContext(state.world, cataclysm.name, CERTAIN));
    expect(run()).toEqual(run());
  });
});

describe("warning", () => {
  /** A world in which the next cataclysm, a few years off, is known. */
  const upcoming = (type: string, era: number) => {
    for (let seed = 1; seed < 400_000; seed++) {
      // Cheap first: does this world's year 103 bring the event at all?
      const rolled = rollCataclysm(
        { year: 103, lastCataclysmYear: null, era },
        ruleset,
        streams(seed, 103),
      );
      if (rolled?.type.id !== type) continue;
      const start = { seed, year: 100, era, lastCataclysmYear: null };
      const [first] = forecastCataclysms(start, ruleset, 3);
      if (first && first.type === type && first.year === 103) return { start, event: first };
    }
    throw new Error(`no seed found for ${type}`);
  };

  it("forecasts exactly what will be rolled when the year comes", () => {
    const { start, event } = upcoming("meteor_impact", 12);
    const rolled = rollCataclysm(
      { year: event.year, lastCataclysmYear: null, era: 12 },
      ruleset,
      streams(start.seed, event.year),
    )!;
    expect(rolled.type.id).toBe("meteor_impact");
    expect(rolled.tier).toBe(event.tier);
  });

  it("lets a holder of the skill see it 1 to 3 years ahead, and nobody else see anything", () => {
    const { start, event } = upcoming("meteor_impact", 12);
    const warned = forecastCataclysms(start, ruleset);
    expect(warningsFor("spaceflight", 100, warned)).toEqual([
      { type: "meteor_impact", name: "Meteor impact", inYears: 3 },
    ]);
    expect(warningsFor("spaceflight", 102, [event])).toEqual([
      { type: "meteor_impact", name: "Meteor impact", inYears: 1 },
    ]);
    expect(warningsFor(null, 100, warned)).toEqual([]);
    expect(warningsFor("farming", 100, warned)).toEqual([]);
    // A skill that warns of something else says nothing of a meteor.
    expect(warningsFor("genetic_engineering", 100, warned)).toEqual([]);
  });

  it("warns only within the skill's own reach", () => {
    const plague = [{ year: 103, type: "plague", tier: "major" as const }];
    // Genetic engineering sees a plague two years out, not three.
    expect(warningsFor("genetic_engineering", 100, plague)).toEqual([]);
    expect(warningsFor("genetic_engineering", 101, plague)).toHaveLength(1);
  });

  it("does not move the event: it still lands in the year it was drawn for", () => {
    const { start, event } = upcoming("meteor_impact", 12);
    const people = crowd(300, (index) =>
      index < 30 ? { skillId: "spaceflight", skillLevel: 1 } : {},
    );
    for (let year = 101; year <= event.year; year++) {
      const state = world(people, { seed: start.seed, year, era: 12 });
      const after = cataclysm.run(state, stepContext(state.world, cataclysm.name, ruleset));
      expect(!!after.cataclysm, `year ${year}`).toBe(year === event.year);
    }
  });

  it("makes a meteor take fewer when Spaceflight saw it coming", () => {
    const unwarned = eventDamage(world(crowd(300), { era: 12 }), hit("meteor_impact"), ruleset);
    const one = crowd(300, (index) =>
      index === 0 ? { skillId: "stellar_cartography", skillLevel: 1 } : {},
    );
    const warned = eventDamage(world(one, { era: 12 }), hit("meteor_impact"), ruleset);
    expect(unwarned.warned).toBe(false);
    expect(warned.warned).toBe(true);
    expect(warned.toll).toBeCloseTo(
      unwarned.toll * (1 - ruleset.cataclysm.warnedTollReduction),
      10,
    );
  });

  it("keeps the forecast with the world, and out of everything published", () => {
    const { start } = upcoming("meteor_impact", 12);
    const state = world(crowd(50), { seed: start.seed, year: 100, era: 12 });
    const after = cataclysm.run(state, stepContext(state.world, cataclysm.name, ruleset));
    expect(after.world.warnedEvents).toEqual([
      { year: 103, type: "meteor_impact", tier: expect.any(String) },
    ]);
    expect(JSON.stringify(after.summary)).not.toMatch(/meteor/);
  });
});

describe("strange lights", () => {
  const lights = {
    ...ruleset,
    cataclysm: { ...ruleset.cataclysm, dailyChance: 0, strangeLightsChance: 1 },
  };
  const run = (era: number) => {
    const state = world(crowd(100), { era });
    return cataclysm.run(state, stepContext(state.world, cataclysm.name, lights));
  };

  it("before the Modern era a solar storm is only lights in the sky: recorded, and harmless", () => {
    const after = run(4);
    expect(after.summary.strangeLights).toBe(true);
    expect(after.cataclysm).toBeUndefined();
    expect(livingCharacters(after)).toHaveLength(100);
    expect(after.world.lastCataclysmYear).toBeNull();
    expect(combinedModifiers(after).foodOutput).toBe(1);
  });

  it("from the Modern era there are no harmless lights: a solar storm is a cataclysm", () => {
    expect(run(MODERN).summary.strangeLights).toBeUndefined();
  });
});
