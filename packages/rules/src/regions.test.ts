import { describe, expect, it } from "vitest";
import {
  RULESET_DEFAULTS,
  type Ruleset,
  SKILL_CATALOGUE,
  TERRAIN_TYPES,
  type YearProject,
  type YearRegion,
  type YearState,
  applyMigration,
  births,
  cataclysmEvent,
  crowdingCapacity,
  densityFactors,
  deployedRegistry,
  eventDamage,
  foodIsShared,
  hazardWeight,
  hungerFactors,
  linked,
  migration,
  neighboursOf,
  openRegion,
  pickAffectedRegions,
  pickBirthRegion,
  regionalToll,
  rngFor,
  rulesetSchema,
  seedHomeland,
  selectDeaths,
  stepContext,
  strike,
  tally,
  tallyYear,
  terrainYield,
} from "./index";
import { crowd, doing, person, region, world } from "./test-support";

const ruleset: Ruleset = RULESET_DEFAULTS;
const YEAR = 50;
const streams = (seed: number) => (key: string | number) => rngFor(seed, YEAR, `test.${key}`);
const land = (id: number, terrain: string, extra: Partial<YearRegion> = {}): YearRegion => ({
  ...region(id),
  terrain,
  ...extra,
});
/** A world of the given regions, each bordering the homeland. */
const mapped = (
  characters: ReturnType<typeof crowd>,
  regions: YearRegion[],
  overrides: Partial<YearState["world"]> = {},
): YearState => ({
  ...world(characters, overrides),
  regions,
  regionLinks: regions.slice(1).map((entry) => [1, entry.id] as const),
  skills: SKILL_CATALOGUE,
});

describe("terrain", () => {
  it("has the four kinds of land, each with a yield, bonuses, room and hazards", () => {
    expect([...TERRAIN_TYPES]).toEqual(["river_valley", "coast", "mountain", "steppe"]);
    expect(Object.keys(ruleset.terrain).sort()).toEqual([...TERRAIN_TYPES].sort());
    expect(rulesetSchema.safeParse(ruleset).success).toBe(true);
    const { steppe: _gone, ...rest } = ruleset.terrain;
    expect(rulesetSchema.safeParse({ ...ruleset, terrain: rest }).success).toBe(false);
  });

  it("gives each its character: valleys fertile and flooded, coasts for trade, mountains safe from floods and shaken, steppe for herds and first to dry", () => {
    const t = ruleset.terrain;
    expect(t.river_valley.foodYield).toBeGreaterThan(t.mountain.foodYield);
    expect(hazardWeight("river_valley", "great_flood", ruleset)).toBeGreaterThan(1);
    expect(t.coast.tradeBonus).toBeGreaterThan(1);
    expect(hazardWeight("mountain", "great_flood", ruleset)).toBe(0);
    expect(hazardWeight("mountain", "earthquake", ruleset)).toBeGreaterThan(1);
    expect(hazardWeight("river_valley", "earthquake", ruleset)).toBe(0);
    expect(t.steppe.herdingBonus).toBeGreaterThan(1);
    for (const other of ["river_valley", "coast", "mountain"] as const) {
      expect(hazardWeight("steppe", "megadrought", ruleset)).toBeGreaterThan(
        hazardWeight(other, "megadrought", ruleset),
      );
    }
    // An event the terrain does not name strikes it as it strikes anywhere.
    expect(hazardWeight("coast", "plague", ruleset)).toBe(1);
  });

  it("multiplies Work's food by the land's yield, exactly as the ruleset sets it", () => {
    const fed = (terrain: string, skillId: string | null = null) =>
      tallyYear(
        mapped(
          crowd(20, () => ({ skillId, skillLevel: skillId ? 1 : 0 })),
          [land(1, terrain, { foodReserve: 1000 })],
          { era: 3 },
        ),
        ruleset,
        (key) => rngFor(1, YEAR, key),
      ).food.produced;
    for (const terrain of TERRAIN_TYPES) {
      expect(fed(terrain) / fed("river_valley"), terrain).toBeCloseTo(
        ruleset.terrain[terrain].foodYield / ruleset.terrain.river_valley.foodYield,
        2,
      );
    }
    // Herders on the steppe out-produce the same herders in a river valley.
    expect(fed("steppe", "herding")).toBeGreaterThan(fed("river_valley", "herding"));
    expect(terrainYield("steppe", "herding", ruleset)).toBe(
      ruleset.terrain.steppe.foodYield * ruleset.terrain.steppe.herdingBonus,
    );
    expect(terrainYield("coast", "trade", ruleset)).toBe(
      ruleset.terrain.coast.foodYield * ruleset.terrain.coast.tradeBonus,
    );
    expect(terrainYield("coast", "farming", ruleset)).toBe(ruleset.terrain.coast.foodYield);
  });
});

describe("the homeland and discovery", () => {
  it("picks the homeland's terrain from the world's seed, the same every time", () => {
    expect(seedHomeland(42, ruleset)).toEqual(seedHomeland(42, ruleset));
    expect(seedHomeland(42, ruleset)).toMatchObject({ name: "Homeland", mapX: 0, mapY: 0 });
    const seen = new Set(
      Array.from({ length: 200 }, (_, seed) => seedHomeland(seed, ruleset).terrain),
    );
    expect([...seen].sort()).toEqual([...TERRAIN_TYPES].sort());
  });

  const CERTAIN: Ruleset = {
    ...ruleset,
    stoneAge: { ...ruleset.stoneAge, exploreDiscoveryChance: 1 },
    explore: { ...ruleset.explore, regionShare: 1 },
  };
  const explorers = (count: number, regions: YearRegion[] = [land(1, "river_valley")]) =>
    mapped(doing(count, "explore"), regions);
  const run = (state: YearState, rules: Ruleset = CERTAIN) =>
    tallyYear(state, rules, (key) => rngFor(state.world.seed, YEAR, key));

  it("opens one new region when land is found, beside the homeland and bordering it", () => {
    const result = run(explorers(1));
    expect(result.newRegions).toHaveLength(1);
    const found = result.newRegions[0]!;
    expect(TERRAIN_TYPES).toContain(found.terrain);
    expect([found.mapX, found.mapY]).toEqual([1, 0]);
    expect(found.linkedRegionIds).toEqual([1]);
    expect(found.name).toMatch(/^Eastern /);
    expect(found.capacity).toBe(
      Math.round(region(1).capacity * ruleset.terrain[found.terrain].room),
    );
    expect(result.discoveries).toEqual([{ characterId: 1, lineageId: 1, kind: "region" }]);
    // The same world and year: the same region.
    expect(run(explorers(1)).newRegions).toEqual(result.newRegions);
  });

  it("opens only the ruleset's number a year: other land found adds knowledge instead", () => {
    const result = run(explorers(10));
    expect(result.newRegions).toHaveLength(ruleset.regions.maxOpenedPerYear);
    expect(result.discoveries.filter((entry) => entry.kind === "region")).toHaveLength(1);
    expect(result.discoveries.filter((entry) => entry.kind === "knowledge")).toHaveLength(9);
    expect(result.knowledge.gained).toBe(9 * ruleset.stoneAge.knowledgePerDiscovery);
  });

  it("never opens more than the most a world can have: at eight, a find adds knowledge and no region", () => {
    const full = Array.from({ length: ruleset.regions.max }, (_, index) =>
      land(index + 1, "coast"),
    );
    expect(ruleset.regions.max).toBe(8);
    const result = run(explorers(3, full));
    expect(result.newRegions).toEqual([]);
    expect(result.discoveries.every((entry) => entry.kind === "knowledge")).toBe(true);
    expect(result.knowledge.gained).toBe(3 * ruleset.stoneAge.knowledgePerDiscovery);
    expect(openRegion(full, 0, rngFor(1, 1, "x"), ruleset)).toBeNull();
    // One short of full: the last place opens, and it borders its neighbours on the ring too.
    const last = openRegion(
      full.slice(0, 7).map((entry, index) => ({
        ...entry,
        mapX: [0, 1, 1, 0, -1, -1, -1][index]!,
        mapY: [0, 0, 1, 1, 1, 0, -1][index]!,
      })),
      0,
      rngFor(1, 1, "x"),
      ruleset,
    )!;
    expect([last.mapX, last.mapY]).toEqual([0, -1]);
    expect(last.linkedRegionIds).toEqual([1, 2, 6, 7]);
  });

  it("doubles the chance of a discovery under clear skies, exactly", () => {
    const base = ruleset.stoneAge.exploreDiscoveryChance;
    const count = (multiplier: number) => {
      let found = 0;
      for (let seed = 1; seed <= 400; seed++) {
        const state = {
          ...mapped(doing(50, "explore"), [land(1, "river_valley")], { seed }),
          conditions: { discoveryMultiplier: multiplier },
        };
        found += run(state, ruleset).knowledge.discoveries;
      }
      return found / (400 * 50);
    };
    expect(count(1)).toBeGreaterThan(base * 0.9);
    expect(count(1)).toBeLessThan(base * 1.1);
    expect(count(2) / count(1)).toBeGreaterThan(1.85);
    expect(count(2) / count(1)).toBeLessThan(2.15);
  });

  it("as a step, records the new region for the year and for the saver", () => {
    const state = explorers(1);
    const after = tally.run(state, stepContext(state.world, "tally", CERTAIN));
    expect(after.newRegions).toHaveLength(1);
    expect(after.summary.regionDiscovered).toEqual({
      regions: [{ name: after.newRegions![0]!.name, terrain: after.newRegions![0]!.terrain }],
    });
    // The step again gives the same region: a rerun opens no second one.
    expect(tally.run(state, stepContext(state.world, "tally", CERTAIN)).newRegions).toEqual(
      after.newRegions,
    );
  });
});

describe("room and crowding, region by region", () => {
  const packed = (frontier = 2) =>
    mapped(
      [...crowd(1200, () => ({ regionId: 1 })), ...crowd(frontier, () => ({ regionId: 2 }), 5000)],
      [land(1, "river_valley"), land(2, "steppe", { capacity: 105 })],
    );

  it("lets each region hold its own share of what the era allows", () => {
    const state = packed();
    const home = crowdingCapacity(state, state.regions[0]!, ruleset);
    expect(crowdingCapacity(state, state.regions[1]!, ruleset)).toBeCloseTo((home * 105) / 150, 6);
  });

  it("a crowding die-off falls on the packed homeland only", () => {
    const state = packed(200);
    const fired = [{ trigger: "density", expectedToll: 0.1 }];
    const factors = densityFactors(state, fired, ruleset)!;
    expect(factors.get(2)).toBe(0);
    expect(factors.get(1)).toBeCloseTo(1400 / 1200, 6);

    const selections = selectDeaths(state, 0.1, ruleset, streams(3), ["disease"], factors);
    const risk = (regionId: number) => {
      const ids = new Set(
        state.characters.filter((entry) => entry.regionId === regionId).map((entry) => entry.id),
      );
      const here = selections.filter((selection) => ids.has(selection.characterId));
      return here.reduce((sum, selection) => sum + selection.risk, 0) / here.length;
    };
    // The frontier carries no more than the least anyone can carry.
    expect(risk(2)).toBeLessThanOrEqual(ruleset.risk.probabilityFloor * 1.5 + 0.02);
    expect(risk(1)).toBeGreaterThan(risk(2) * 3);
    const deadIn = (regionId: number) =>
      selections.filter(
        (selection) =>
          selection.died &&
          state.characters.find((entry) => entry.id === selection.characterId)!.regionId ===
            regionId,
      ).length;
    expect(deadIn(1)).toBeGreaterThan(80);
    expect(deadIn(2)).toBeLessThan(15);
  });

  it("spreads any other trigger that fired the same year over everyone", () => {
    const state = packed(200);
    const both = densityFactors(
      state,
      [
        { trigger: "density", expectedToll: 0.1 },
        { trigger: "low_stability", expectedToll: 0.1 },
      ],
      ruleset,
    )!;
    expect(both.get(2)).toBeCloseTo(0.5, 6);
    expect(both.get(1)).toBeCloseTo(0.5 + 0.5 * (1400 / 1200), 6);
    // Without crowding among what fired, nothing is regional.
    expect(
      densityFactors(state, [{ trigger: "low_stability", expectedToll: 0.1 }], ruleset),
    ).toBeUndefined();
  });

  it("an Aqueduct raises the limit of its own region and no other", () => {
    const aqueduct: YearProject = {
      id: 1,
      type: "aqueduct",
      regionId: 2,
      eraAvailable: 5,
      labourRequired: 10,
      progress: 10,
      state: "complete",
      completedYear: 1,
      strength: 1,
      contributorLineageIds: [],
    };
    const bare = packed();
    const built = { ...bare, projectList: [aqueduct] };
    const b = ruleset.projectDefinitions.benefits.aqueductDensity;
    expect(crowdingCapacity(built, built.regions[1]!, ruleset)).toBeCloseTo(
      crowdingCapacity(bare, bare.regions[1]!, ruleset) * b,
      6,
    );
    expect(crowdingCapacity(built, built.regions[0]!, ruleset)).toBe(
      crowdingCapacity(bare, bare.regions[0]!, ruleset),
    );
    // Destroyed, it helps nobody.
    const gone = { ...bare, projectList: [{ ...aqueduct, state: "destroyed" as const }] };
    expect(crowdingCapacity(gone, gone.regions[1]!, ruleset)).toBe(
      crowdingCapacity(bare, bare.regions[1]!, ruleset),
    );
  });
});

describe("food, region by region", () => {
  /** A fed homeland beside a frontier where nobody gathers. */
  const split = (traders = 0) =>
    mapped(
      [
        ...crowd(40, (index) => ({
          regionId: 1,
          ...(index < traders ? { skillId: "trade", skillLevel: 1 } : {}),
        })),
        ...crowd(10, () => ({ regionId: 2, action: "rest" as const }), 500),
      ],
      [land(1, "river_valley", { foodReserve: 200 }), land(2, "steppe", { foodReserve: 0 })],
      { era: 3 },
    );
  const run = (state: YearState) => tallyYear(state, ruleset, (key) => rngFor(1, YEAR, key));

  it("before trade, a hungry region draws nothing from a full one", () => {
    const state = split();
    expect(foodIsShared(state, ruleset)).toBe(false);
    const result = run(state);
    expect(result.shared).toBe(false);
    const [home, frontier] = result.regions;
    expect(home!.shortfall).toBe(0);
    expect(home!.reserve).toBeGreaterThan(0);
    expect(frontier!.shortfall).toBeGreaterThan(0);
    expect(frontier!.reserve).toBe(0);
    // Hunger falls on the frontier alone.
    const after = tally.run(state, stepContext(state.world, "tally", ruleset));
    const hunger = hungerFactors(after)!;
    expect(hunger.get(1)).toBe(0);
    expect(hunger.get(2)).toBe(1);
  });

  it("once enough hold Trade, the stores are one: a surplus here covers a deficit there, in the same year", () => {
    const traders = Math.ceil(50 * ruleset.regions.tradeUnlockShare);
    const state = split(traders);
    expect(foodIsShared(state, ruleset)).toBe(true);
    const result = run(state);
    expect(result.shared).toBe(true);
    expect(result.food.shortfall).toBe(0);
    expect(result.regions.every((entry) => entry.shortfall === 0)).toBe(true);
    // One store, held where the people are, and counted once.
    const apart = run(split());
    expect(result.food.reserve).toBeLessThanOrEqual(apart.food.reserve + apart.food.produced + 1);
    expect(result.regions[0]!.reserve / result.regions[1]!.reserve).toBeCloseTo(40 / 10, 1);
    expect(result.regions[0]!.reserve + result.regions[1]!.reserve).toBeCloseTo(
      result.food.reserve,
      2,
    );
  });

  it("keeps one era and one pool of knowledge for the whole world", () => {
    const state = split();
    const after = tally.run(state, stepContext(state.world, "tally", ruleset));
    expect(Object.keys(after.regions[0]!)).not.toContain("era");
    expect(Object.keys(after.regions[0]!)).not.toContain("knowledge");
    expect(typeof after.world.knowledge).toBe("number");
  });
});

describe("migrating", () => {
  const three = (people: ReturnType<typeof crowd>) => ({
    ...mapped(people, [land(1, "river_valley"), land(2, "coast"), land(3, "steppe")]),
    // 1 borders 2, 2 borders 3: 1 does not border 3.
    regionLinks: [
      [1, 2],
      [2, 3],
    ] as const,
  });

  it("knows who borders whom", () => {
    const links = [
      [1, 2],
      [2, 3],
    ] as const;
    expect(linked(links, 2, 1)).toBe(true);
    expect(linked(links, 1, 3)).toBe(false);
    expect(neighboursOf(links, 2)).toEqual([1, 3]);
    expect(neighboursOf(undefined, 2)).toEqual([]);
  });

  it("moves a migrant to the bordering region they chose, and nobody else", () => {
    const state = three([
      person(1, { action: "migrate", targetRegionId: 2 }),
      person(2, { action: "work", targetRegionId: 2 }),
      person(3, { action: "migrate", targetRegionId: 3 }),
      person(4, { action: "migrate", targetRegionId: null }),
      person(5, { action: "migrate", targetRegionId: 2, alive: false }),
      person(6, { action: "migrate", targetRegionId: 9 }),
    ]);
    expect(applyMigration(state).map((entry) => entry.regionId)).toEqual([2, 1, 1, 1, 1, 1]);
  });

  it("produces nothing in the year of the move, and the move comes after the tally", () => {
    const state = three([person(1, { action: "migrate", targetRegionId: 2 }), person(2)]);
    const context = (name: string) => stepContext(state.world, name, ruleset);
    const tallied = tally.run(state, context("tally"));
    const alone = tally.run(three([person(2)]), context("tally"));
    expect((tallied.summary.tally as { food: { produced: number } }).food.produced).toBe(
      (alone.summary.tally as { food: { produced: number } }).food.produced,
    );
    const moved = migration.run(tallied, context("migration"));
    expect(moved.characters[0]!.regionId).toBe(2);
    expect(moved.characters[1]!.regionId).toBe(1);
    const names = deployedRegistry().tally.map((handler) => handler.name);
    expect(names.indexOf("migration")).toBeGreaterThan(names.indexOf("tally"));
  });

  it("counts the migrant's risk where they went: a disaster in the old region no longer reaches them", () => {
    const state = three([
      ...crowd(30, () => ({ regionId: 1 })),
      person(100, { action: "migrate", targetRegionId: 2 }),
    ]);
    const moved = migration.run(state, stepContext(state.world, "migration", ruleset));
    let died = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const after = regionalToll(moved, [1], {
        toll: 0.5,
        cause: "cataclysm",
        causeOfDeath: "great_flood",
        ruleset,
        stream: streams(seed),
      });
      if (!after.state.characters.find((entry) => entry.id === 100)!.alive) died += 1;
    }
    expect(died).toBe(0);
  });
});

describe("where newborns go", () => {
  it("picks the region with the most free room, the lower id on a tie", () => {
    const rooms = [
      { regionId: 1, room: 20 },
      { regionId: 2, room: 10 },
    ];
    expect(
      pickBirthRegion(
        rooms,
        new Map([
          [1, 10],
          [2, 6],
        ]),
      ),
    ).toBe(1);
    expect(
      pickBirthRegion(
        rooms,
        new Map([
          [1, 17],
          [2, 6],
        ]),
      ),
    ).toBe(2);
    expect(
      pickBirthRegion(
        rooms,
        new Map([
          [1, 14],
          [2, 4],
        ]),
      ),
    ).toBe(1);
    expect(pickBirthRegion([], new Map())).toBeNull();
  });

  it("places each newborn by the room left at that moment, so they spread out", () => {
    const state: YearState = {
      ...mapped(
        [...crowd(40, () => ({ regionId: 1 })), ...crowd(4, () => ({ regionId: 2 }), 900)],
        [land(1, "river_valley"), land(2, "coast", { capacity: 75 })],
      ),
      queue: Array.from({ length: 30 }, (_, index) => ({ lineageId: 700 + index })),
    };
    const after = births.run(state, stepContext(state.world, "births", ruleset));
    const born = after.births;
    expect(born.length).toBeGreaterThan(1);
    const rooms = state.regions.map((entry) => ({
      regionId: entry.id,
      room: crowdingCapacity(state, entry, ruleset),
    }));
    // Replay the placements: each went to the region with the most free room then.
    const people = new Map([
      [1, 40],
      [2, 4],
    ]);
    for (const birth of born) {
      expect(birth.regionId).toBe(pickBirthRegion(rooms, people));
      people.set(birth.regionId, people.get(birth.regionId)! + 1);
    }
    // Everyone born has exactly one region, and it is a discovered one.
    expect(born.every((birth) => [1, 2].includes(birth.regionId))).toBe(true);
  });
});

describe("where a cataclysm strikes", () => {
  const terrains = (list: string[]) => list.map((terrain, index) => land(index + 1, terrain));
  const hit = (id: string, tier: "minor" | "major" | "extinction" = "minor") => ({
    tier,
    type: cataclysmEvent(id)!,
    toll: 0.2,
    effectYears: 3,
    outputMultiplier: 0.7,
  });
  const pick = (
    state: YearState,
    id: string,
    tier: "minor" | "major" | "extinction",
    seed: number,
  ) => pickAffectedRegions(state, hit(id, tier), ruleset, rngFor(seed, YEAR, "region"));

  it("a minor event strikes one region; a major one, that region and at most the ruleset's number of its neighbours", () => {
    const state = mapped(
      crowd(40, (index) => ({ regionId: (index % 4) + 1 })),
      terrains(["coast", "coast", "coast", "coast"]),
    );
    for (let seed = 1; seed <= 30; seed++) {
      expect(pick(state, "plague", "minor", seed)).toHaveLength(1);
      const major = pick(state, "plague", "major", seed);
      expect(major.length).toBeGreaterThanOrEqual(1);
      expect(major.length).toBeLessThanOrEqual(1 + ruleset.regions.majorSpread);
      // Every one beyond the first borders the first.
      const [first] = pick(state, "plague", "minor", seed);
      for (const id of major) {
        expect(id === first || linked(state.regionLinks, id, first!)).toBe(true);
      }
      expect(pick(state, "plague", "major", seed)).toEqual(major);
    }
  });

  it("an extinction-level event strikes every discovered region, and no undiscovered one", () => {
    const state = mapped(crowd(10), [
      ...terrains(["coast", "mountain", "steppe"]),
      land(4, "coast", { discovered: false }),
    ]);
    expect(pick(state, "meteor_impact", "extinction", 1)).toEqual([1, 2, 3]);
  });

  it("never floods a mountain or shakes a river valley, and strikes nowhere when there is no ground for it", () => {
    const state = mapped(
      crowd(40, (index) => ({ regionId: (index % 4) + 1 })),
      terrains(["river_valley", "mountain", "coast", "steppe"]),
    );
    for (let seed = 1; seed <= 200; seed++) {
      for (const tier of ["minor", "major"] as const) {
        expect(pick(state, "great_flood", tier, seed)).not.toContain(2);
        expect(pick(state, "earthquake", tier, seed)).not.toContain(1);
      }
    }
    const peaks = mapped(crowd(10), terrains(["mountain"]));
    expect(pick(peaks, "great_flood", "major", 1)).toEqual([]);
    expect(pick(peaks, "earthquake", "major", 1)).toEqual([1]);
  });

  it("strikes likelier ground more often", () => {
    const state = mapped(
      crowd(20, (index) => ({ regionId: (index % 2) + 1 })),
      terrains(["steppe", "coast"]),
    );
    let steppe = 0;
    for (let seed = 1; seed <= 600; seed++) {
      if (pick(state, "megadrought", "minor", seed)[0] === 1) steppe += 1;
    }
    expect(steppe / 600).toBeGreaterThan(0.65);
  });

  it("volcanic winter, an ice age and a solar storm strike everywhere at any size", () => {
    const state = mapped(crowd(10), terrains(["coast", "mountain", "steppe"]));
    for (const id of ["volcanic_winter", "ice_age", "solar_storm"]) {
      expect(pick(state, id, "minor", 3)).toEqual([1, 2, 3]);
    }
    expect(cataclysmEvent("meteor_impact")!.tiers).not.toContain("minor");
  });

  it("draws the dead from the struck region first, and from elsewhere only when it cannot give enough", () => {
    const state = mapped(
      [...crowd(100, () => ({ regionId: 1 })), ...crowd(100, () => ({ regionId: 2 }), 1000)],
      terrains(["coast", "coast"]),
    );
    const input = { cause: "cataclysm" as const, causeOfDeath: "plague", ruleset };
    const deadIn = (after: YearState, regionId: number) =>
      after.characters.filter((entry) => !entry.alive && entry.regionId === regionId).length;
    let struck = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const { state: after, record } = regionalToll(state, [1], {
        ...input,
        toll: 0.2,
        stream: streams(seed),
      });
      // 20% of 200 is 40 lives: all of them from the hundred who were struck.
      expect(deadIn(after, 2)).toBe(0);
      expect(record).toMatchObject({ living: 200, expectedDeaths: 40, toll: 0.2 });
      struck += deadIn(after, 1);
    }
    expect(struck / 20).toBeGreaterThan(30);
    expect(struck / 20).toBeLessThan(50);
    // 60% of 200 is 120: more than the hundred struck. The rest come from elsewhere.
    const { state: worse } = regionalToll(state, [1], {
      ...input,
      toll: 0.6,
      stream: streams(5),
    });
    expect(deadIn(worse, 1)).toBeGreaterThan(75);
    expect(deadIn(worse, 2)).toBeGreaterThan(5);
    expect(deadIn(worse, 2)).toBeLessThan(60);
  });

  it("an earthquake takes twice the share where the struck region is twice as crowded", () => {
    const shaken = (people: number) =>
      eventDamage(
        mapped(
          [...crowd(people, () => ({ regionId: 1 })), ...crowd(10, () => ({ regionId: 2 }), 9000)],
          terrains(["mountain", "mountain"]),
        ),
        hit("earthquake", "major"),
        ruleset,
        [1],
      ).toll;
    expect(shaken(1000) / shaken(500)).toBeCloseTo(2, 6);
  });

  it("a flood empties the store where it struck only, and a Granary there saves part of it", () => {
    const granary: YearProject = {
      id: 1,
      type: "granary",
      regionId: 1,
      eraAvailable: 2,
      labourRequired: 10,
      progress: 10,
      state: "complete",
      completedYear: 1,
      strength: 1,
      contributorLineageIds: [],
    };
    const base = mapped(
      crowd(20, (index) => ({ regionId: (index % 2) + 1 })),
      [land(1, "river_valley", { foodReserve: 1000 }), land(2, "coast", { foodReserve: 1000 })],
    );
    const after = (projects: YearProject[]) =>
      strike({ ...base, projectList: projects }, hit("great_flood"), ruleset, streams(2), [1]);
    const lost = ruleset.cataclysm.events.great_flood.reserveLoss;
    const bare = after([]);
    expect(bare.regions[0]!.foodReserve).toBeCloseTo(1000 * (1 - lost), 6);
    expect(bare.regions[1]!.foodReserve).toBe(1000);
    expect(bare.cataclysm!.regionIds).toEqual([1]);
    const kept = after([granary]);
    expect(kept.regions[0]!.foodReserve).toBeCloseTo(
      1000 * (1 - lost * ruleset.projectDefinitions.benefits.granaryFloodLoss),
      6,
    );
    // A Granary elsewhere changes nothing here.
    expect(after([{ ...granary, regionId: 2 }]).regions[0]!.foodReserve).toBeCloseTo(
      1000 * (1 - lost),
      6,
    );
  });

  it("volcanic winter cuts food for the whole world in the same year", () => {
    const base = mapped(crowd(20), terrains(["coast", "mountain"]));
    const after = strike(base, hit("volcanic_winter", "major"), ruleset, streams(2));
    expect(after.world.outputMultiplier).toBeLessThan(1);
    expect(after.cataclysm!.regionIds).toEqual([1, 2]);
  });
});
