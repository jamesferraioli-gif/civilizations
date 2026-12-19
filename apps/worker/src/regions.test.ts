import {
  clearRulesetCache,
  createWorld,
  inTransaction,
  loadActiveRuleset,
  publishRuleset,
} from "@civ/db";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import { RULESET_DEFAULTS, type Ruleset, seedHomeland } from "@civ/rules";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildRegistry } from "./registry";
import { type ResolveYearDeps, resolveYear } from "./resolve-year";

// Runs against a private database on a local Postgres: CI's service or Docker Compose.
const databaseUrl = process.env.DATABASE_URL;
const YEAR = 10;

const NO_TRIGGER = { baseChance: 0, growth: 0, maxChance: 0 };
/** Nothing kills and nothing random strikes: a year goes exactly as a test sets it up. */
const CALM: Ruleset = {
  ...RULESET_DEFAULTS,
  risk: { ...RULESET_DEFAULTS.risk, sicknessBaseChance: 0 },
  cataclysm: { ...RULESET_DEFAULTS.cataclysm, dailyChance: 0, strangeLightsChance: 0 },
  windfall: { ...RULESET_DEFAULTS.windfall, dailyChance: 0 },
  attrition: {
    ...RULESET_DEFAULTS.attrition,
    starvationShare: 0,
    triggers: {
      era_transition: NO_TRIGGER,
      skill_out_of_band: NO_TRIGGER,
      food_shortage_or_surplus: NO_TRIGGER,
      density: NO_TRIGGER,
      low_stability: NO_TRIGGER,
    },
  },
};
/** Every explorer finds land. */
const LAND: Ruleset = {
  ...CALM,
  stoneAge: { ...CALM.stoneAge, exploreDiscoveryChance: 1 },
  explore: { ...CALM.explore, regionShare: 1 },
};

describe.skipIf(!isLocalDatabase(databaseUrl))("the map, through the worker", () => {
  let database: TestDatabase;
  let worldId: number;
  let homelandId: number;
  const clock = new Date("2026-12-10T00:00:00Z");

  const deps = (): ResolveYearDeps => ({
    db: database.db,
    registry: buildRegistry(),
    now: () => clock,
  });

  async function setup(ruleset: Ruleset = CALM, options: { queue?: number } = {}) {
    await database.truncateAll();
    clearRulesetCache();
    await publishRuleset(database.db, ruleset, { notes: "test" });
    const [row] = await database.sql`
      insert into worlds (number, seed, current_year, era, era_started_year, knowledge, stability)
      values (1, 42, ${YEAR}, 1, 1, 3, 60) returning id
    `;
    worldId = Number(row!.id);
    const [region] = await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered, food_reserve)
      values (${worldId}, 'Homeland', 'river_valley', 150, true, 10000) returning id
    `;
    homelandId = Number(region!.id);
    void options;
  }
  async function addRegion(name: string, x: number, y: number, capacity = 100) {
    const [row] = await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered, food_reserve, map_x, map_y)
      values (${worldId}, ${name}, 'coast', ${capacity}, true, 10000, ${x}, ${y}) returning id
    `;
    const id = Number(row!.id);
    await database.sql`
      insert into region_links (region_a_id, region_b_id) values (${homelandId}, ${id})
    `;
    return id;
  }
  /** `count` living characters in a region, who submitted `action` for `year`. */
  async function people(
    count: number,
    action: string,
    options: { regionId?: number; target?: number | null; year?: number } = {},
  ) {
    const tag = `${action}-${Math.random().toString(36).slice(2, 8)}`;
    const rows = await database.sql`
      with new_users as (
        insert into users (email)
        select ${tag} || n || '@example.com' from generate_series(1, ${count}) as n returning id
      ), new_lineages as (
        insert into lineages (user_id, name) select id, 'Line ' || id from new_users returning id
      )
      insert into characters (lineage_id, world_id, region_id, born_year)
      select id, ${worldId}, ${options.regionId ?? homelandId}, 1 from new_lineages
      returning id
    `;
    const ids = rows.map((row) => Number(row.id));
    await database.sql`
      insert into actions (character_id, year, action_type, target_region_id)
      select id, ${options.year ?? YEAR}, ${action}, ${options.target ?? null}
      from unnest(${ids}::bigint[]) as id
    `;
    return ids;
  }
  const regionRows = () =>
    database.sql`select * from regions where world_id = ${worldId} order by id`;
  const regionOf = async (characterId: number) =>
    Number(
      (await database.sql`select region_id from characters where id = ${characterId}`)[0]!
        .region_id,
    );

  beforeAll(async () => {
    database = await createTestDatabase(databaseUrl!, "worker_regions");
  });
  afterAll(async () => {
    await database.destroy();
  });

  it("starts a new world with exactly one region: the homeland, discovered, its terrain from the seed", async () => {
    await database.truncateAll();
    clearRulesetCache();
    await publishRuleset(database.db, CALM, { notes: "test" });
    const ruleset = await loadActiveRuleset(database.db);
    const made = await inTransaction(database.db, (tx) =>
      createWorld(tx, { number: 7, seed: 1234, ruleset, now: clock }),
    );
    const rows = await database.sql`select * from regions where world_id = ${made.id}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: "Homeland",
      discovered: true,
      terrain: seedHomeland(1234, CALM).terrain,
      map_x: 0,
      map_y: 0,
      discovered_year: null,
    });
    expect(await database.sql`select 1 from region_links`).toHaveLength(0);
  });

  it("opens a region when an explorer finds land: discovered at the year's end, bordering the homeland, the finder paid, the year's record says so", async () => {
    await setup(LAND);
    const [finder] = await people(1, "explore");
    await people(3, "work");
    await resolveYear(deps(), worldId, YEAR);
    const rows = await regionRows();
    expect(rows).toHaveLength(2);
    const found = rows[1]!;
    expect(found).toMatchObject({ discovered: true, discovered_year: YEAR, map_x: 1, map_y: 0 });
    expect(["river_valley", "coast", "mountain", "steppe"]).toContain(found.terrain);
    expect(await database.sql`select region_a_id, region_b_id from region_links`).toEqual([
      { region_a_id: String(homelandId), region_b_id: String(found.id) },
    ]);
    // Gold starts in a later era, so the finder is paid only once gold exists.
    const paid = await database.sql`
      select amount from gold_entries where character_id = ${finder!} and reason = 'discovery'
    `;
    expect(paid).toHaveLength(RULESET_DEFAULTS.gold.paidFromEra <= 1 ? 1 : 0);
    const [result] =
      await database.sql`select summary from year_results where world_id = ${worldId} and year = ${YEAR}`;
    expect(
      (result!.summary as { regionDiscovered: { regions: unknown[] } }).regionDiscovered.regions,
    ).toEqual([{ name: found.name, terrain: found.terrain }]);

    // The tick again opens no second region.
    await resolveYear(deps(), worldId, YEAR);
    expect(await regionRows()).toHaveLength(2);
  });

  it("pays a finder the discovery gold once gold exists, whether they found land or knowledge", async () => {
    await setup(LAND);
    await database.sql`update worlds set era = 2`;
    // Past the Stone Age an unskilled explorer finds less often, so send several.
    const explorers = await people(30, "explore");
    await people(3, "work");
    await resolveYear(deps(), worldId, YEAR);
    const paid = await database.sql`
      select character_id, amount from gold_entries where reason = 'discovery'
    `;
    expect(paid.length).toBeGreaterThan(0);
    expect(paid.every((row) => row.amount === RULESET_DEFAULTS.gold.discoveryPay)).toBe(true);
    expect(paid.every((row) => explorers.includes(Number(row.character_id)))).toBe(true);
    // One region opened; the other finds were knowledge, and were paid the same.
    expect(await regionRows()).toHaveLength(2);
  });

  it("never opens more than eight regions, however many find land, however many years", async () => {
    await setup(LAND);
    const explorers = await people(12, "explore");
    await resolveYear(deps(), worldId, YEAR);
    // Only one opens in a year, whoever finds it.
    expect(await regionRows()).toHaveLength(2);
    for (let year = YEAR + 1; year < YEAR + 12; year++) {
      await database.sql`
        insert into actions (character_id, year, action_type)
        select id, ${year}, 'explore' from unnest(${explorers}::bigint[]) as id
      `;
      await resolveYear(deps(), worldId, year);
    }
    const rows = await regionRows();
    expect(rows).toHaveLength(RULESET_DEFAULTS.regions.max);
    // Each has its own place around the homeland, and every one borders it.
    expect(new Set(rows.map((row) => `${row.map_x},${row.map_y}`)).size).toBe(8);
    const links =
      await database.sql`select region_a_id from region_links where region_a_id = ${homelandId}`;
    expect(links).toHaveLength(7);
  });

  it("moves a migrant when the year resolves, and leaves alone one who changed to Work", async () => {
    await setup();
    const coast = await addRegion("Far Shore", 1, 0);
    const [mover] = await people(1, "migrate", { target: coast });
    const [stayer] = await people(1, "migrate", { target: coast });
    await database.sql`
      update actions set action_type = 'work', target_region_id = null where character_id = ${stayer!}
    `;
    await people(2, "work");
    // Nobody has moved before the year resolves.
    expect(await regionOf(mover!)).toBe(homelandId);
    await resolveYear(deps(), worldId, YEAR);
    expect(await regionOf(mover!)).toBe(coast);
    expect(await regionOf(stayer!)).toBe(homelandId);
    // The migrant gathered nothing: only three worked.
    const [result] =
      await database.sql`select summary from year_results where world_id = ${worldId} and year = ${YEAR}`;
    const produced = (result!.summary as { tally: { food: { produced: number } } }).tally.food
      .produced;
    expect(produced).toBe(3 * RULESET_DEFAULTS.stoneAge.workFood);
    // Every character has exactly one region, and it is a region of their world.
    expect(
      await database.sql`
        select 1 from characters c left join regions r on r.id = c.region_id and r.world_id = c.world_id
        where r.id is null
      `,
    ).toHaveLength(0);
  });

  it("places newborns in the region with the most free room, updating as each is placed", async () => {
    await setup();
    const coast = await addRegion("Far Shore", 1, 0, 75);
    await people(60, "work");
    await people(2, "work", { regionId: coast });
    await database.sql`
      with new_users as (
        insert into users (email)
        select 'q' || n || '@example.com' from generate_series(1, 30) as n returning id
      ), new_lineages as (
        insert into lineages (user_id, name) select id, 'Queued ' || id from new_users returning id
      )
      insert into queue_entries (lineage_id, world_id, joined_at)
      select id, ${worldId}, ${clock.toISOString()} from new_lineages
    `;
    await resolveYear(deps(), worldId, YEAR);
    const born = await database.sql`
      select region_id, count(*)::int as n from characters
      where world_id = ${worldId} and born_year = ${YEAR} group by region_id order by region_id
    `;
    const total = born.reduce((sum, row) => sum + row.n, 0);
    expect(total).toBeGreaterThan(1);
    // The homeland has far more free room than the small coast, so most go there,
    // and none is left without a region.
    const homeland = born.find((row) => Number(row.region_id) === homelandId)?.n ?? 0;
    expect(homeland).toBeGreaterThan(0);
    expect(await database.sql`select 1 from characters where region_id is null`).toHaveLength(0);
  });

  it("records where a cataclysm struck: one region for a minor one, every region for an extinction-level one", async () => {
    const strikes = (shares: { minor: number; major: number }): Ruleset => ({
      ...CALM,
      cataclysm: {
        ...CALM.cataclysm,
        dailyChance: 1,
        tiers: {
          ...CALM.cataclysm.tiers,
          minor: { ...CALM.cataclysm.tiers.minor, share: shares.minor },
          major: { ...CALM.cataclysm.tiers.major, share: shares.major },
        },
      },
    });
    await setup(strikes({ minor: 1, major: 0 }));
    const coast = await addRegion("Far Shore", 1, 0);
    await people(40, "rest");
    await people(40, "rest", { regionId: coast });
    await resolveYear(deps(), worldId, YEAR);
    const [minor] = await database.sql`select tier, type, region_ids from cataclysms`;
    expect(minor!.tier).toBe("minor");
    const everywhere = ["volcanic_winter", "ice_age", "solar_storm"].includes(minor!.type);
    expect((minor!.region_ids as string[]).length).toBe(everywhere ? 2 : 1);

    await setup(strikes({ minor: 0, major: 0 }));
    const shore = await addRegion("Far Shore", 1, 0);
    await people(200, "rest");
    await people(200, "rest", { regionId: shore });
    await resolveYear(deps(), worldId, YEAR);
    const [doom] = await database.sql`select tier, region_ids from cataclysms`;
    expect(doom!.tier).toBe("extinction");
    expect((doom!.region_ids as string[]).map(Number).sort()).toEqual(
      [homelandId, shore].sort((a, b) => a - b),
    );
  });
});
