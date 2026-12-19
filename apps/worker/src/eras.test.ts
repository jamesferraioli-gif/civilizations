import { clearRulesetCache, loadEraTable, publishRuleset, seedCatalogues } from "@civ/db";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import { ERA_TABLE, EraTableError, RULESET_DEFAULTS, type Ruleset } from "@civ/rules";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildRegistry } from "./registry";
import { type ResolveYearDeps, resolveYear } from "./resolve-year";

// Runs against a private database on a local Postgres: CI's service or Docker Compose.
const databaseUrl = process.env.DATABASE_URL;
const YEAR = 10;

/** The deployed rules with everything that kills switched off but an era's transition. */
const NO_TRIGGER = { baseChance: 0, growth: 0, maxChance: 0 };
const RULES: Ruleset = {
  ...RULESET_DEFAULTS,
  attrition: {
    ...RULESET_DEFAULTS.attrition,
    triggers: {
      era_transition: RULESET_DEFAULTS.attrition.triggers.era_transition,
      skill_out_of_band: NO_TRIGGER,
      food_shortage_or_surplus: NO_TRIGGER,
      density: NO_TRIGGER,
      low_stability: NO_TRIGGER,
    },
    starvationShare: 0,
  },
  risk: { ...RULESET_DEFAULTS.risk, sicknessBaseChance: 0 },
  cataclysm: { ...RULESET_DEFAULTS.cataclysm, dailyChance: 0 },
  births: { ...RULESET_DEFAULTS.births, yearlyRate: 0, queueShare: 0 },
  // Politics has its own tests: here nothing strains or breaks.
  politics: { ...RULESET_DEFAULTS.politics, snapsFromEra: 99 },
};
/** The transition's die-off comes in the year after the era begins, without fail. */
const CERTAIN: Ruleset = {
  ...RULES,
  eras: {
    ...RULES.eras,
    transition: { ...RULES.eras.transition, firstYear: 2, baseChance: 1, certainFromYear: 3 },
  },
};
/** The transition's die-off never comes. */
const NEVER: Ruleset = {
  ...RULES,
  eras: {
    ...RULES.eras,
    transition: { ...RULES.eras.transition, firstYear: 9000, certainFromYear: 9001 },
  },
};

describe.skipIf(!isLocalDatabase(databaseUrl))("eras, played through the worker", () => {
  let database: TestDatabase;
  let worldId: number;
  let homelandId: number;
  let clock: Date;
  let year: number;

  const deps = (): ResolveYearDeps => ({
    db: database.db,
    registry: buildRegistry(),
    now: () => clock,
  });
  async function resolve() {
    const result = await resolveYear(deps(), worldId, year);
    if (result.status !== "resolved") throw new Error(`year ${year}: ${JSON.stringify(result)}`);
    year++;
    clock = new Date(clock.getTime() + 24 * 60 * 60 * 1000);
    return result;
  }
  async function rules(ruleset: Ruleset) {
    await publishRuleset(database.db, ruleset, { notes: "test" });
    clearRulesetCache();
  }
  /** `count` living people, the first `skilled` of whom hold `skillId` since `sinceYear`. */
  async function people(count: number, skilled = 0, skillId = "farming", sinceYear = 3) {
    await database.sql`
      with new_users as (
        insert into users (email)
        select 'p' || n || '-' || ${year}::int || '@example.com' from generate_series(1, ${count}) as n
        returning id, email
      ), new_lineages as (
        insert into lineages (user_id, name)
        select id, split_part(email, '@', 1) from new_users order by id
        returning id
      ), numbered as (
        select id, row_number() over (order by id) as position from new_lineages
      )
      insert into characters (lineage_id, world_id, region_id, born_year, skill_id, skill_level, skill_since_year)
      select id, ${worldId}, ${homelandId}, 1,
        case when position <= ${skilled} then ${skillId} end,
        case when position <= ${skilled} then 1 else 0 end,
        case when position <= ${skilled} then ${sinceYear}::int end
      from numbered
    `;
  }
  const world = async () => (await database.sql`select * from worlds where id = ${worldId}`)[0]!;
  const summaryOf = async (of: number) =>
    (
      await database.sql`select summary from year_results where world_id = ${worldId} and year = ${of}`
    )[0]!.summary;

  beforeAll(async () => {
    database = await createTestDatabase(databaseUrl!, "worker_eras");
  });

  beforeEach(async () => {
    await database.truncateAll();
    clearRulesetCache();
    clock = new Date("2026-12-10T00:00:05Z");
    year = YEAR;
    await rules(NEVER);
    const [row] = await database.sql`
      insert into worlds (number, seed, current_year, knowledge) values (1, 42, ${YEAR}, 4) returning id
    `;
    worldId = Number(row!.id);
    const [region] = await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered, food_reserve)
      values (${worldId}, 'Homeland', 'river_valley', 1000, true, 5000) returning id
    `;
    homelandId = Number(region!.id);
  });

  afterAll(async () => {
    await database.destroy();
  });

  it("checks the era after births and before any die-off, and the floor after everything that kills", () => {
    const registry = buildRegistry();
    const names = (step: keyof typeof registry) => registry[step].map((handler) => handler.name);
    expect(names("eraCheck")).toEqual(["eraCheck", "projectSpawn", "projectUpkeep"]);
    expect(Object.keys(registry).indexOf("births")).toBeLessThan(
      Object.keys(registry).indexOf("eraCheck"),
    );
    expect(Object.keys(registry).indexOf("eraCheck")).toBeLessThan(
      Object.keys(registry).indexOf("attrition"),
    );
    expect(names("cataclysmAndWindfall")).toEqual([
      "cataclysm",
      "projectDestruction",
      "windfall",
      "collapse",
      "upkeepFloor",
    ]);
  });

  it("seeds the fifteen eras, and reads back exactly the table in the rules", async () => {
    expect(await loadEraTable(database.db)).toEqual(ERA_TABLE);
    // Seeding again changes nothing.
    expect(await seedCatalogues(database.db)).toMatchObject({ eras: 15 });
    expect(await loadEraTable(database.db)).toEqual(ERA_TABLE);
  });

  it("refuses to seed an era table that disagrees with the skills, naming the era", async () => {
    const wrong = ERA_TABLE.map((row) =>
      row.number === 4
        ? { ...row, coreSkillIds: ["blacksmithing"], newSkillIds: ["blacksmithing"] }
        : row,
    );
    await expect(seedCatalogues(database.db, { eras: wrong })).rejects.toThrow(EraTableError);
    await expect(seedCatalogues(database.db, { eras: wrong })).rejects.toThrow(
      /Era 4 \(Iron Age\)/,
    );
    const unnamed = ERA_TABLE.map((row) =>
      row.number === 9 ? { ...row, transitionRisk: "" } : row,
    );
    await expect(seedCatalogues(database.db, { eras: unnamed })).rejects.toThrow(
      /Era 9 \(Modern\)/,
    );
    // Nothing was written by the failed seeds.
    expect(await loadEraTable(database.db)).toEqual(ERA_TABLE);
  });

  it("holds in the Stone Age, and says which conditions are missing", async () => {
    await people(100, 29);
    await resolve();
    expect(await world()).toMatchObject({
      era: 1,
      transition_start_year: null,
      highest_era_reached: 1,
    });
    const { eraProgress: era } = await summaryOf(YEAR);
    expect(era).toMatchObject({ number: 1, name: "Stone Age", advanced: null });
    expect(era.conditions.gateway).toMatchObject({ met: false, have: 0.29, need: 0.3 });
    expect(era.conditions.knowledge.met).toBe(true);
    expect(era.conditions.years).toMatchObject({ met: true, have: 10, need: 10 });
  });

  it("enters the Agricultural era the year all three conditions hold, and records the transition", async () => {
    await people(100, 30);
    await resolve();
    expect(await world()).toMatchObject({
      era: 2,
      era_started_year: YEAR,
      transition_start_year: YEAR,
      transition_era: 2,
      highest_era_reached: 2,
      years_below_floor: 0,
      floor_status: "above",
    });
    // Everyone took up farming in the same year: fully together.
    expect((await world()).transition_sync_score).toBe(1);
    const { eraProgress: era } = await summaryOf(YEAR);
    expect(era.advanced).toEqual({ from: "Stone Age", to: "Agricultural", risk: "Famine" });
    // Nothing anywhere says when the die-off will come.
    const columns = Object.keys(await world());
    expect(columns.filter((name) => /die_?off|resolve|due/.test(name))).toEqual([]);
  });

  it("brings the transition's die-off once, records what lay behind it, and ends the transition", async () => {
    await rules(CERTAIN);
    await people(100, 30);
    await resolve();
    expect((await world()).era).toBe(2);
    const result = await resolve();
    expect(result.deaths).toBeGreaterThan(0);
    expect(await world()).toMatchObject({
      era: 2,
      transition_start_year: null,
      transition_era: null,
      transition_sync_score: null,
    });
    const [event] = await database.sql`
      select triggers, factors, final_toll from attrition_events where world_id = ${worldId}
    `;
    expect(
      event!.triggers
        .filter((entry: { fired: boolean }) => entry.fired)
        .map((entry: { trigger: string }) => entry.trigger),
    ).toEqual(["era_transition"]);
    const [factor] = event!.factors.triggers;
    expect(factor.rule).toMatchObject({ era: 2, syncScore: 1 });
    expect(factor.label).toContain("Famine");
    // The Agricultural era's range, times luck.
    expect(Number(event!.final_toll)).toBeGreaterThan(0.17 * 0.6);
    expect(Number(event!.final_toll)).toBeLessThan(0.28 * 1.4);
    // The dead lose their skill; the living keep theirs, and the year they took it up.
    const [kept] = await database.sql`
      select count(*)::int as n from characters
      where died_year is null and skill_id = 'farming' and skill_since_year = 3
    `;
    expect(kept!.n).toBeGreaterThan(0);
    const [cleared] = await database.sql`
      select count(*)::int as n from characters where died_year is not null and skill_since_year is not null
    `;
    expect(cleared!.n).toBe(0);
    // It does not come again.
    await resolve();
    expect((await database.sql`select 1 from attrition_events`).length).toBe(1);
  });

  it("counts years below the floor, falls one era in the fifth, and takes nobody's skill", async () => {
    // An Iron Age world with too few holding its core skills.
    await database.sql`
      update worlds set era = 4, era_started_year = 1, highest_era_reached = 4, knowledge = 30
      where id = ${worldId}
    `;
    await people(100, 5, "blacksmithing");
    for (let below = 1; below <= 4; below++) {
      await resolve();
      expect(await world(), `year ${below}`).toMatchObject({
        era: 4,
        years_below_floor: below,
        floor_status: "below",
        regression_count: 0,
      });
    }
    expect((await summaryOf(year - 1)).upkeep).toMatchObject({
      yearsBelowFloor: 4,
      yearsToFall: 5,
      fell: null,
    });
    await resolve();
    expect(await world()).toMatchObject({
      era: 3,
      era_started_year: year - 1,
      regression_count: 1,
      highest_era_reached: 4,
      // Without a Library, half the knowledge is lost.
      knowledge: 15,
    });
    expect((await summaryOf(year - 1)).upkeep.fell).toMatchObject({
      from: "Iron Age",
      to: "Bronze Age",
    });
    const [smiths] = await database.sql`
      select count(*)::int as n from characters where skill_id = 'blacksmithing' and skill_level = 1
    `;
    expect(smiths!.n).toBe(5);
  });

  it("ends the world when too few are left to keep an era going, and opens the next", async () => {
    await database.sql`
      update worlds set era = 4, era_started_year = 1, highest_era_reached = 4 where id = ${worldId}
    `;
    await people(60, 30, "blacksmithing");
    // 200 were alive two years ago: the Iron Age needs 92 of them. 60 are left.
    await database.sql`
      insert into year_results (world_id, year, summary) values
        (${worldId}, ${YEAR - 2}, '{"population": {"end": 200}}'),
        (${worldId}, ${YEAR - 1}, '{"population": {"end": 60}}')
    `;
    const result = await resolve();
    expect(result).toMatchObject({ deaths: 60, living: 0 });
    const [ended] =
      await database.sql`select status, final_record from worlds where id = ${worldId}`;
    expect(ended!.status).toBe("ended");
    expect(ended!.final_record).toMatchObject({ cause: "wipe_out", furthest_era: 4 });
    const summary = await summaryOf(YEAR);
    expect(summary.collapse).toMatchObject({
      collapsed: true,
      line: 92,
      living: 60,
      recentPeak: 200,
    });
    // Everyone goes to the queue of a new world, in the Stone Age.
    const [next] = await database.sql`select era, current_year from worlds where status = 'active'`;
    expect(next).toMatchObject({ era: 1, current_year: 1 });
    expect((await database.sql`select 1 from queue_entries`).length).toBe(60);
  });

  it("does not end a world that has only shrunk slowly", async () => {
    await database.sql`
      update worlds set era = 4, era_started_year = 1, highest_era_reached = 4 where id = ${worldId}
    `;
    await people(60, 30, "blacksmithing");
    await database.sql`
      insert into year_results (world_id, year, summary) values
        (${worldId}, ${YEAR - 2}, '{"population": {"end": 64}}'),
        (${worldId}, ${YEAR - 1}, '{"population": {"end": 60}}')
    `;
    await resolve();
    expect((await world()).status).toBe("active");
    expect((await summaryOf(YEAR)).collapse).toMatchObject({ collapsed: false });
  });

  it("starts the count again in any year back above the floor", async () => {
    await database.sql`
      update worlds set era = 4, era_started_year = 1, highest_era_reached = 4, years_below_floor = 4
      where id = ${worldId}
    `;
    await people(100, 40, "blacksmithing");
    await resolve();
    expect(await world()).toMatchObject({ era: 4, years_below_floor: 0, floor_status: "above" });
  });
});
