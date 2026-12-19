import { describe, expect, it } from "vitest";
import {
  PROJECT_STATES,
  PROJECT_TYPES,
  RULESET_DEFAULTS,
  type Ruleset,
  SKILL_CATALOGUE,
  type YearProject,
  type YearState,
  applyBuildLabour,
  applyRegression,
  buildTarget,
  builderRoll,
  builderShare,
  cataclysmEvent,
  crowdingCapacity,
  deployedRegistry,
  destroyProjects,
  destroyedByCataclysm,
  eventDamage,
  getModifiers,
  givesBenefit,
  labourRequiredFor,
  meteorNotice,
  projectDestruction,
  projectLabour,
  projectSpawn,
  projectUpkeep,
  rngFor,
  rulesetSchema,
  sizeAttrition,
  spawnProjects,
  stepContext,
  stepUpkeep,
  tallyYear,
  triggerState,
} from "./index";
import { ERA_TABLE } from "./eras/catalogue";
import { crowd, doing, person, region, world } from "./test-support";

const ruleset: Ruleset = RULESET_DEFAULTS;
const YEAR = 50;
const project = (type: YearProject["type"], overrides: Partial<YearProject> = {}): YearProject => ({
  id: 1,
  type,
  regionId: 1,
  eraAvailable: ruleset.projectDefinitions.types[type].eraAvailable,
  labourRequired: 10,
  progress: 0,
  state: "open",
  completedYear: null,
  strength: 1,
  contributorLineageIds: [],
  ...overrides,
});
/** A project finished long ago and kept up. */
const standing = (type: YearProject["type"], overrides: Partial<YearProject> = {}) =>
  project(type, { state: "complete", completedYear: 10, progress: 10, ...overrides });
const withProjects = (state: YearState, projectList: YearProject[]): YearState => ({
  ...state,
  projectList,
  skills: SKILL_CATALOGUE,
});
const context = (state: YearState, handler: string) => stepContext(state.world, handler, ruleset);
const eraNumber = (name: string) => ERA_TABLE.find((era) => era.name === name)!.number;

describe("project definitions", () => {
  it("has the ten founder projects and the colony ship, and no other type", () => {
    expect([...PROJECT_TYPES]).toEqual([
      "granary",
      "walls",
      "aqueduct",
      "library",
      "hospital",
      "university",
      "sewers",
      "seed_vault",
      "planetary_defence",
      "ark",
      "colony_ship",
    ]);
    expect([...PROJECT_STATES]).toEqual(["open", "complete", "decaying", "ruined", "destroyed"]);
    expect(Object.keys(ruleset.projectDefinitions.types).sort()).toEqual([...PROJECT_TYPES].sort());
  });

  it("opens each project in the era the design names", () => {
    const from = (type: YearProject["type"]) => ruleset.projectDefinitions.types[type].eraAvailable;
    expect(from("granary")).toBe(eraNumber("Agricultural"));
    expect(from("walls")).toBe(eraNumber("Bronze Age"));
    expect(from("aqueduct")).toBe(eraNumber("Classical"));
    expect(from("library")).toBe(eraNumber("Classical"));
    expect(from("hospital")).toBe(eraNumber("Medieval"));
    expect(from("university")).toBe(eraNumber("Renaissance and Exploration"));
    expect(from("sewers")).toBe(eraNumber("Industrial"));
    expect(from("seed_vault")).toBe(eraNumber("Information"));
    expect(from("planetary_defence")).toBe(eraNumber("Present"));
    expect(from("ark")).toBe(eraNumber("Interplanetary"));
    expect(from("colony_ship")).toBe(eraNumber("Interstellar"));
  });

  it("refuses a ruleset with a project missing or a number out of range", () => {
    const { granary: _gone, ...rest } = ruleset.projectDefinitions.types;
    expect(
      rulesetSchema.safeParse({
        ...ruleset,
        projectDefinitions: { ...ruleset.projectDefinitions, types: rest },
      }).success,
    ).toBe(false);
    expect(
      rulesetSchema.safeParse({
        ...ruleset,
        projectDefinitions: { ...ruleset.projectDefinitions, minBuilderShare: 2 },
      }).success,
    ).toBe(false);
    expect(rulesetSchema.safeParse(ruleset).success).toBe(true);
  });

  it("sizes a project to the people alive, and each colony ship above the last", () => {
    expect(labourRequiredFor("granary", 400, 0, ruleset)).toBe(200);
    // Never sized for fewer than the floor.
    expect(labourRequiredFor("granary", 3, 0, ruleset)).toBe(10);
    const ships = [0, 1, 2].map((founded) =>
      labourRequiredFor("colony_ship", 100, founded, ruleset),
    );
    expect(ships[1]).toBeGreaterThan(ships[0]!);
    expect(ships[2]).toBeGreaterThan(ships[1]!);
    expect(ships[1]).toBe(Math.round(ships[0]! * ruleset.projectDefinitions.colonyShipMultiplier));
  });
});

describe("opening projects", () => {
  const at = (era: number, projectList: YearProject[] = []) =>
    withProjects(world(crowd(40), { era, year: YEAR }), projectList);

  it("opens a Granary, in the homeland, when the world reaches the Agricultural era", () => {
    expect(spawnProjects(at(1), ruleset)).toEqual([]);
    const opened = spawnProjects(at(2), ruleset);
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({
      id: null,
      type: "granary",
      regionId: 1,
      state: "open",
      progress: 0,
      strength: 1,
    });
  });

  it("opens nothing twice, and every project stands in exactly one region", () => {
    const first = spawnProjects(at(5), ruleset);
    expect(first.map((entry) => entry.type)).toEqual(["granary", "walls", "aqueduct", "library"]);
    expect(spawnProjects(at(5, first), ruleset)).toEqual(first);
    for (const entry of first) expect(Number.isInteger(entry.regionId)).toBe(true);
  });

  it("opens a type afresh once the old one is destroyed, and never a colony ship", () => {
    const lost = standing("granary", { state: "destroyed", strength: 0 });
    const again = spawnProjects(at(2, [lost]), ruleset);
    expect(again.map((entry) => [entry.type, entry.state])).toEqual([
      ["granary", "destroyed"],
      ["granary", "open"],
    ]);
    expect(spawnProjects(at(15), ruleset).map((entry) => entry.type)).not.toContain("colony_ship");
  });

  it("as a step, opens them only in a world that has projects at all", () => {
    const bare = world(crowd(40), { era: 2 });
    expect(projectSpawn.run(bare, context(bare, "projectSpawn"))).toBe(bare);
    const after = projectSpawn.run(at(2), context(at(2), "projectSpawn"));
    expect(after.projectList).toHaveLength(1);
    expect(after.projects).toEqual({ open: 1 });
    expect(after.summary.projects).toEqual({ opened: ["granary"] });
    // The step again: nothing more.
    expect(projectSpawn.run(after, context(after, "projectSpawn"))).toBe(after);
  });
});

describe("Build", () => {
  const builders = (count: number, overrides = {}) =>
    crowd(count, () => ({ action: "build" as const, ...overrides }));

  it("puts a builder's year into the project aimed at, and makes no food", () => {
    const granary = project("granary", { id: 7, labourRequired: 100 });
    const state = withProjects(world(builders(4, { targetProjectId: 7 }), { era: 2 }), [granary]);
    const result = applyBuildLabour(state, () => 1);
    expect(result.projects[0]!.progress).toBe(4);
    expect(result.labour).toHaveLength(4);
    expect(result.unspent).toBe(0);
    const tally = tallyYear(state, ruleset, (key) => rngFor(1, YEAR, key));
    expect(tally.food.produced).toBe(0);
    expect(tally.actionCounts.build).toBe(4);
  });

  it("with no target, goes to the open project in the builder's region nearest to done", () => {
    const projects = [
      project("granary", { id: 1, labourRequired: 100, progress: 10 }),
      project("walls", { id: 2, labourRequired: 100, progress: 80 }),
      project("library", { id: 3, labourRequired: 5, progress: 4, regionId: 2 }),
    ];
    expect(buildTarget(person(1), projects)).toBe(1);
    expect(buildTarget(person(1, { regionId: 2 }), projects)).toBe(2);
    expect(buildTarget(person(1, { regionId: 3 }), projects)).toBe(-1);
  });

  it("does not count a Build aimed at another region's project there: it stays in the builder's region", () => {
    const projects = [
      project("granary", { id: 1, labourRequired: 100 }),
      project("walls", { id: 2, labourRequired: 100, regionId: 2 }),
    ];
    expect(buildTarget(person(1, { targetProjectId: 2 }), projects)).toBe(0);
    // And with nothing to build in their region, the labour is unspent.
    const state = withProjects(world(builders(3, { regionId: 3 })), projects);
    const result = applyBuildLabour(state, () => 1);
    expect(result.unspent).toBe(3);
    expect(result.projects.map((entry) => entry.progress)).toEqual([0, 0]);
  });

  it("adds a lineage's labour once for the year, and counts a skilled builder for more", () => {
    const state = withProjects(
      world(
        [
          person(1, { action: "build", lineageId: 9 }),
          person(2, { action: "build", lineageId: 9 }),
          person(3, { action: "build", lineageId: 4, skillId: "masonry", skillLevel: 1 }),
          person(4, { action: "work" }),
          person(5, { action: "build", alive: false }),
        ],
        { era: 6 },
      ),
      [project("granary", { labourRequired: 1000 })],
    );
    const after = projectLabour.run(state, context(state, "projectLabour"));
    const byLineage = Object.fromEntries(
      after.projectLabour!.map((entry) => [entry.lineageId, entry.labour]),
    );
    // Two builders of one lineage are one line on the roll, twice one builder's worth.
    expect(after.projectLabour).toHaveLength(2);
    expect(byLineage[9]).toBeGreaterThan(0);
    // A mason's year is worth more than an unskilled builder's.
    expect(byLineage[4]).toBeGreaterThan(byLineage[9]! / 2);
    expect(after.projectList![0]!.progress).toBeCloseTo(byLineage[9]! + byLineage[4]!, 6);
    expect(after.projectList![0]!.contributorLineageIds).toEqual([9, 4]);
  });

  it("finishes a project when its progress reaches what it needs, once", () => {
    const granary = project("granary", {
      labourRequired: 10,
      progress: 8,
      contributorLineageIds: [50, 2],
    });
    const state = withProjects(world([...builders(3), person(50, { lineageId: 50 })]), [granary]);
    const after = projectLabour.run(state, context(state, "projectLabour"));
    expect(after.projectList![0]).toMatchObject({
      state: "complete",
      completedYear: YEAR,
      strength: 1,
    });
    expect(after.summary.projects).toEqual({ completed: ["granary"] });
    // Everyone living whose lineage ever put something in is credited: the
    // three builders, and the donor of an earlier year.
    expect([...after.projectContributors!].sort((a, b) => a - b)).toEqual([1, 2, 3, 50]);
    // Run again on the result: it is already complete, and nothing is finished twice.
    const again = projectLabour.run(
      { ...after, summary: {}, projectContributors: [] },
      context(after, "projectLabour"),
    );
    expect(again.summary.projects).toBeUndefined();
    expect(again.projectList![0]!.completedYear).toBe(YEAR);
  });

  it("finishes a project that gold alone carried over the line", () => {
    const state = withProjects(world(crowd(3)), [
      project("granary", { progress: 10, labourRequired: 10, contributorLineageIds: [2] }),
    ]);
    const after = projectLabour.run(state, context(state, "projectLabour"));
    expect(after.projectList![0]!.state).toBe("complete");
    expect(after.projectContributors).toEqual([2]);
  });
});

describe("the roll of builders", () => {
  it("lists each lineage once, its years added up, by labour plus gold, largest first", () => {
    const roll = builderRoll([
      { lineageId: 1, labour: 3, gold: 0 },
      { lineageId: 2, labour: 0, gold: 9 },
      { lineageId: 1, labour: 2, gold: 1 },
      { lineageId: 3, labour: 6, gold: 0 },
      { lineageId: 4, labour: 6, gold: 0 },
    ]);
    expect(roll).toEqual([
      { lineageId: 2, labour: 0, gold: 9, total: 9, rank: 1 },
      { lineageId: 1, labour: 5, gold: 1, total: 6, rank: 2 },
      { lineageId: 3, labour: 6, gold: 0, total: 6, rank: 3 },
      { lineageId: 4, labour: 6, gold: 0, total: 6, rank: 4 },
    ]);
  });
});

describe("benefits", () => {
  const none = getModifiers([], YEAR, ruleset);
  const having = (...projects: YearProject[]) => getModifiers(projects, YEAR, ruleset);
  const b = ruleset.projectDefinitions.benefits;

  it("gives nothing while being built, in the year it is finished, or once destroyed", () => {
    expect(givesBenefit(project("granary"), YEAR)).toBe(false);
    expect(givesBenefit(standing("granary", { completedYear: YEAR }), YEAR)).toBe(false);
    expect(givesBenefit(standing("granary", { completedYear: YEAR - 1 }), YEAR)).toBe(true);
    expect(givesBenefit(standing("granary", { state: "destroyed" }), YEAR)).toBe(false);
    expect(givesBenefit(standing("granary", { state: "ruined", strength: 0 }), YEAR)).toBe(false);
    expect(having(project("granary"), standing("walls", { completedYear: YEAR }))).toEqual(none);
  });

  it("Granary: a larger food store, and famine and drought take fewer", () => {
    const built = having(standing("granary"));
    expect(built.foodCapMult).toBe(b.granaryReserveCap);
    expect(built.famineTollMult).toBe(b.granaryFamineToll);
    expect(built.droughtTollMult).toBe(b.granaryDroughtToll);

    // The store: the same year, with and without.
    const fed = (projects: YearProject[]) =>
      tallyYear(
        withProjects(world(doing(100, "work"), { era: 2 }, [100_000]), projects),
        ruleset,
        (key) => rngFor(1, YEAR, key),
      ).food.reserve;
    expect(fed([standing("granary")])).toBeCloseTo(fed([]) * b.granaryReserveCap, 6);

    // Famine: the same die-off, seeded the same, with and without.
    const famine = [{ trigger: "food_shortage_or_surplus" as const, imbalance: 1 }];
    const toll = (scale: Record<string, number>) =>
      sizeAttrition(famine, 2, ruleset, rngFor(5, YEAR, "luck"), 1, scale).finalToll;
    const without = toll({});
    const withGranary = toll({ food_shortage_or_surplus: built.famineTollMult });
    expect(withGranary).toBeLessThan(without);
    expect(withGranary).toBeCloseTo(without * b.granaryFamineToll, 10);

    // Drought.
    const drought = (projects: YearProject[]) =>
      eventDamage(
        withProjects(world(crowd(100)), projects),
        {
          tier: "major",
          type: cataclysmEvent("megadrought")!,
          toll: 0.2,
          effectYears: 4,
          outputMultiplier: 0.6,
        },
        ruleset,
      ).toll;
    expect(drought([standing("granary")])).toBeCloseTo(drought([]) * b.granaryDroughtToll, 10);
  });

  it("Walls: steadier, and unrest takes fewer", () => {
    const built = having(standing("walls"));
    expect(built.stabilityBonus).toBe(b.wallsStability);
    expect(built.conflictTollMult).toBe(b.wallsConflictToll);
    const stability = (projects: YearProject[]) =>
      tallyYear(
        withProjects(world(doing(50, "work"), { era: 3, stability: 40 }, [500]), projects),
        ruleset,
        (key) => rngFor(1, YEAR, key),
      ).stability.after;
    expect(stability([standing("walls")])).toBeCloseTo(stability([]) + b.wallsStability, 10);
  });

  it("Aqueduct: more room in its own region, and in no other", () => {
    const state = (projects: YearProject[]): YearState => ({
      ...withProjects(world(crowd(10), { era: 5 }, [0, 0]), projects),
    });
    const aqueduct = standing("aqueduct", { regionId: 2 });
    const room = (projects: YearProject[], regionId: number) =>
      crowdingCapacity(state(projects), region(regionId), ruleset);
    expect(room([aqueduct], 2)).toBeCloseTo(room([], 2) * b.aqueductDensity, 10);
    expect(room([aqueduct], 1)).toBe(room([], 1));
  });

  it("Library: knowledge comes through a fall whole, where without one it drops", () => {
    const classical = (projects: YearProject[]) =>
      withProjects(world(crowd(10), { era: 5, knowledge: 200 }), projects);
    expect(applyRegression(classical([standing("library")]), ruleset).world.knowledge).toBe(200);
    expect(applyRegression(classical([]), ruleset).world.knowledge).toBe(
      Math.floor(200 * (1 - ruleset.eras.regression.knowledgeLoss)),
    );
    // A Library in ruins keeps nothing more than no Library does.
    const ruin = standing("library", { state: "ruined", strength: 0 });
    expect(applyRegression(classical([ruin]), ruleset).world.knowledge).toBe(
      applyRegression(classical([]), ruleset).world.knowledge,
    );
  });

  it("Hospital: plague takes fewer. University: knowledge grows faster", () => {
    const plague = (projects: YearProject[]) =>
      eventDamage(
        withProjects(world(crowd(100), { era: 6 }), projects),
        {
          tier: "major",
          type: cataclysmEvent("plague")!,
          toll: 0.2,
          effectYears: 2,
          outputMultiplier: 0.8,
        },
        ruleset,
      ).toll;
    expect(plague([standing("hospital")])).toBeCloseTo(plague([]) * b.hospitalPlagueToll, 10);

    const CERTAIN: Ruleset = {
      ...ruleset,
      stoneAge: { ...ruleset.stoneAge, exploreDiscoveryChance: 1 },
      explore: { ...ruleset.explore, regionShare: 0 },
    };
    const gained = (projects: YearProject[]) =>
      tallyYear(
        withProjects(world(doing(10, "explore"), { era: 7 }, [500]), projects),
        CERTAIN,
        (key) => rngFor(1, YEAR, key),
      ).knowledge.gained;
    expect(gained([])).toBeGreaterThan(0);
    expect(gained([standing("university")])).toBeCloseTo(gained([]) * b.universityKnowledge, 10);
  });

  it("Sewers: sickness among newcomers no longer adds to crowding where every region has them", () => {
    const sick = (projects: YearProject[]): YearState => ({
      ...withProjects(world(crowd(10), { era: 8 }, [0, 0]), projects),
      modifiers: [
        {
          source: "dilemma",
          type: "strangers",
          fromYear: YEAR - 1,
          endsYear: YEAR + 3,
          values: { plagueRisk: 0.4 },
        },
      ],
    });
    expect(triggerState(sick([]), ruleset).plagueRisk).toBe(0.4);
    // One region with Sewers, one without: the sickness still spreads in the other.
    expect(triggerState(sick([standing("sewers")]), ruleset).plagueRisk).toBe(0.4);
    expect(
      triggerState(sick([standing("sewers"), standing("sewers", { id: 2, regionId: 2 })]), ruleset)
        .plagueRisk,
    ).toBe(0);
    expect(having(standing("sewers", { regionId: 2 })).sewersRegions).toEqual(new Set([2]));
    // Decaying sewers do not count.
    expect(
      having(standing("sewers", { state: "decaying", strength: 0.5 })).sewersRegions.size,
    ).toBe(0);
  });

  it("Seed vault: after an extinction-level event, food recovers in half the time", () => {
    const years = (tier: "major" | "extinction", projects: YearProject[]) =>
      eventDamage(
        withProjects(world(crowd(100), { era: 10 }), projects),
        {
          tier,
          type: cataclysmEvent("volcanic_winter")!,
          toll: 0.5,
          effectYears: 8,
          outputMultiplier: 0.4,
        },
        ruleset,
      ).effectYears;
    expect(years("extinction", [standing("seed_vault")])).toBe(years("extinction", []) / 2);
    expect(years("major", [standing("seed_vault")])).toBe(years("major", []));
  });

  it("Planetary defence: a meteor takes fewer, and is seen one to three years ahead by everyone", () => {
    const meteor = (projects: YearProject[]) =>
      eventDamage(
        withProjects(world(crowd(100), { era: 11 }), projects),
        {
          tier: "major",
          type: cataclysmEvent("meteor_impact")!,
          toll: 0.3,
          effectYears: 4,
          outputMultiplier: 0.6,
        },
        ruleset,
      ).toll;
    expect(meteor([standing("planetary_defence")])).toBeCloseTo(
      meteor([]) * b.defenceMeteorToll,
      10,
    );

    const built = having(standing("planetary_defence"));
    const warned = [
      { year: YEAR + 1, type: "plague", tier: "major" },
      { year: YEAR + 1, type: "meteor_impact", tier: "major" },
    ];
    const here = { year: YEAR, seed: 9 };
    // One year off is inside every notice, from the shortest to the longest.
    expect(meteorNotice(warned, here, built, ruleset)).toEqual({ inYears: 1 });
    // The same reading every time: the notice is fixed by the seed and the year.
    expect(meteorNotice(warned, here, built, ruleset)).toEqual(
      meteorNotice(warned, here, built, ruleset),
    );
    // Without a defence, nobody is told. And only ever of a meteor.
    expect(meteorNotice(warned, here, none, ruleset)).toBeNull();
    expect(meteorNotice([warned[0]!], here, built, ruleset)).toBeNull();
    // Never more than the longest notice ahead.
    const far = [{ year: YEAR + b.defenceWarningMax + 1, type: "meteor_impact", tier: "major" }];
    expect(meteorNotice(far, here, built, ruleset)).toBeNull();
    // Across many meteors, each is first seen between the fewest and the most years ahead.
    const firstSeen = new Set<number>();
    for (let lands = 100; lands < 160; lands++) {
      const event = [{ year: lands, type: "meteor_impact", tier: "major" }];
      for (let year = lands - 5; year < lands; year++) {
        const notice = meteorNotice(event, { year, seed: 9 }, built, ruleset);
        if (notice) {
          firstSeen.add(notice.inYears);
          break;
        }
      }
    }
    expect([...firstSeen].sort()).toEqual([1, 2, 3]);
  });

  it("Ark: off until the ruleset turns it on", () => {
    expect(having(standing("ark")).arkActive).toBe(false);
    const on: Ruleset = {
      ...ruleset,
      projectDefinitions: {
        ...ruleset.projectDefinitions,
        benefits: { ...b, arkEnabled: true },
      },
    };
    expect(getModifiers([standing("ark")], YEAR, on).arkActive).toBe(true);
  });

  it("fades with a decaying project's strength", () => {
    const half = having(standing("granary", { state: "decaying", strength: 0.5 }));
    expect(half.foodCapMult).toBeCloseTo(1 + (b.granaryReserveCap - 1) / 2, 10);
    expect(half.famineTollMult).toBeCloseTo(1 - (1 - b.granaryFamineToll) / 2, 10);
  });
});

describe("upkeep", () => {
  const { decayStep, recoveryStep, minBuilderShare } = ruleset.projectDefinitions;
  const few = minBuilderShare / 2;
  const enough = minBuilderShare;

  it("measures builders as a share of the living, by the skill's role", () => {
    const people = [
      person(1, { skillId: "masonry", skillLevel: 1 }),
      person(2, { skillId: "farming", skillLevel: 1 }),
      person(3),
      person(4, { skillId: "masonry", skillLevel: 1, alive: false }),
      person(5, { skillId: "engineering", skillLevel: 1, regionId: 2 }),
    ];
    expect(builderShare(people, SKILL_CATALOGUE)).toBe(2 / 4);
    expect(builderShare(people, SKILL_CATALOGUE, 1)).toBe(1 / 3);
    expect(builderShare(people, SKILL_CATALOGUE, 2)).toBe(1);
    expect(builderShare([], SKILL_CATALOGUE)).toBe(0);
  });

  it("decays a finished project a step a year without enough builders, down to a ruin", () => {
    let projects = [standing("granary")];
    const strengths: number[] = [];
    const states: string[] = [];
    for (let year = 0; year < Math.ceil(1 / decayStep) + 1; year++) {
      projects = stepUpkeep(projects, few, YEAR + year, ruleset);
      strengths.push(Math.round(projects[0]!.strength * 100) / 100);
      states.push(projects[0]!.state);
    }
    expect(strengths.slice(0, 5)).toEqual([0.9, 0.8, 0.7, 0.6, 0.5]);
    expect(states[0]).toBe("decaying");
    expect(states.at(-1)).toBe("ruined");
    expect(projects[0]!.strength).toBe(0);
    expect(getModifiers(projects, YEAR + 20, ruleset).foodCapMult).toBe(1);
  });

  it("mends when the builders return, and is whole again at full strength", () => {
    let projects = [standing("granary", { state: "decaying", strength: 0.5 })];
    projects = stepUpkeep(projects, enough, YEAR, ruleset);
    expect(projects[0]).toMatchObject({ state: "decaying" });
    expect(projects[0]!.strength).toBeCloseTo(0.5 + recoveryStep, 10);
    for (let year = 1; year < 5; year++)
      projects = stepUpkeep(projects, enough, YEAR + year, ruleset);
    expect(projects[0]).toMatchObject({ state: "complete", strength: 1 });
    // A ruin can be brought back too.
    let ruin = [standing("walls", { state: "ruined", strength: 0 })];
    for (let year = 0; year < 6; year++) ruin = stepUpkeep(ruin, enough, YEAR + year, ruleset);
    expect(ruin[0]).toMatchObject({ state: "complete", strength: 1 });
  });

  it("leaves alone a project being built, one finished this year, and one destroyed", () => {
    const untouched = [
      project("granary"),
      standing("walls", { completedYear: YEAR }),
      standing("library", { state: "destroyed", strength: 0 }),
    ];
    expect(stepUpkeep(untouched, 0, YEAR, ruleset)).toEqual(untouched);
  });

  it("as a step, reads the share from the living and records it", () => {
    const state = withProjects(world(crowd(10)), [standing("granary")]);
    const after = projectUpkeep.run(state, context(state, "projectUpkeep"));
    expect(after.projectList![0]!.state).toBe("decaying");
    expect(after.summary.projectUpkeep).toEqual({ builderShare: 0 });
    const kept = withProjects(world(crowd(10, () => ({ skillId: "masonry", skillLevel: 1 }))), [
      standing("granary"),
    ]);
    expect(projectUpkeep.run(kept, context(kept, "projectUpkeep")).projectList![0]!.state).toBe(
      "complete",
    );
  });
});

describe("destruction", () => {
  const stream = (seed: number) => (key: string) => rngFor(seed, YEAR, `destroy.${key}`);
  const projects = [
    standing("granary"),
    standing("walls", { id: 2, regionId: 2 }),
    project("library", { id: 3 }),
  ];

  it("an extinction-level cataclysm destroys every project in the world", () => {
    const lost = destroyedByCataclysm(
      projects,
      { tier: "extinction", regionIds: [1] },
      false,
      ruleset,
      stream(1),
    );
    expect(lost).toEqual([0, 1, 2]);
    expect(destroyProjects(projects, lost).map((entry) => entry.state)).toEqual([
      "destroyed",
      "destroyed",
      "destroyed",
    ]);
  });

  it("a lesser one may destroy only what stands where it struck, and only if it damages buildings", () => {
    const certain: Ruleset = {
      ...ruleset,
      projectDefinitions: { ...ruleset.projectDefinitions, destroyChance: { minor: 1, major: 1 } },
    };
    const never: Ruleset = {
      ...ruleset,
      projectDefinitions: { ...ruleset.projectDefinitions, destroyChance: { minor: 0, major: 0 } },
    };
    const struck = { tier: "major" as const, regionIds: [1] };
    expect(destroyedByCataclysm(projects, struck, true, certain, stream(1))).toEqual([0, 2]);
    expect(destroyedByCataclysm(projects, struck, true, never, stream(1))).toEqual([]);
    expect(destroyedByCataclysm(projects, struck, false, certain, stream(1))).toEqual([]);
  });

  it("rolls the ruleset's chance for each project, the same on every replay", () => {
    const struck = { tier: "major" as const, regionIds: [1, 2] };
    const many = Array.from(
      { length: 2000 },
      (_, seed) =>
        destroyedByCataclysm([standing("granary")], struck, true, ruleset, stream(seed)).length,
    );
    const share = many.reduce((total, lost) => total + lost, 0) / many.length;
    expect(share).toBeGreaterThan(ruleset.projectDefinitions.destroyChance.major - 0.05);
    expect(share).toBeLessThan(ruleset.projectDefinitions.destroyChance.major + 0.05);
    expect(destroyedByCataclysm(projects, struck, true, ruleset, stream(7))).toEqual(
      destroyedByCataclysm(projects, struck, true, ruleset, stream(7)),
    );
  });

  it("as a step, destroys after an earthquake but not after a drought, and a destroyed project cannot be repaired", () => {
    const certain: Ruleset = {
      ...ruleset,
      projectDefinitions: { ...ruleset.projectDefinitions, destroyChance: { minor: 1, major: 1 } },
    };
    const after = (type: string) => {
      const state: YearState = {
        ...withProjects(world(crowd(10)), [standing("granary")]),
        cataclysm: { tier: "major", type, tollPct: 0.2, regionIds: [1], effectYears: 3 },
      };
      return projectDestruction.run(state, stepContext(state.world, "projectDestruction", certain));
    };
    expect(after("megadrought").projectList![0]!.state).toBe("complete");
    const quake = after("earthquake");
    expect(quake.projectList![0]).toMatchObject({ state: "destroyed", strength: 0 });
    expect(quake.summary.projects).toEqual({ destroyed: ["granary"] });
    // Builders cannot mend it, and the type can be opened again beside it.
    const mended = stepUpkeep(quake.projectList!, 1, YEAR + 1, ruleset);
    expect(mended[0]!.state).toBe("destroyed");
    const reopened = spawnProjects({ ...quake, world: { ...quake.world, era: 2 } }, ruleset);
    expect(reopened.map((entry) => entry.state)).toEqual(["destroyed", "open"]);
  });
});

describe("the year's order", () => {
  it("builds in the tally, opens and keeps up after the era check, destroys after the cataclysm", () => {
    const registry = deployedRegistry();
    const names = (step: keyof typeof registry) => registry[step].map((handler) => handler.name);
    expect(names("tally").slice(0, 2)).toEqual(["tally", "projectLabour"]);
    expect(names("eraCheck")).toEqual(["eraCheck", "projectSpawn", "projectUpkeep"]);
    expect(names("cataclysmAndWindfall").slice(0, 2)).toEqual(["cataclysm", "projectDestruction"]);
  });
});
