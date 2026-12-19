import { clearRulesetCache, loadChronicle, loadHall, publishRuleset } from "@civ/db";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import { RULESET_DEFAULTS, type Ruleset } from "@civ/rules";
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
/** A die-off every year, from low stability. */
const DIE_OFF: Ruleset = {
  ...CALM,
  attrition: {
    ...CALM.attrition,
    triggers: {
      ...CALM.attrition.triggers,
      low_stability: { baseChance: 1, growth: 0, maxChance: 1 },
    },
  },
};
/** A cataclysm every year. */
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

describe.skipIf(!isLocalDatabase(databaseUrl))("the chronicle, through the worker", () => {
  let database: TestDatabase;
  let worldId: number;
  let homelandId: number;
  const clock = new Date("2026-12-10T00:00:00Z");

  const deps = (): ResolveYearDeps => ({
    db: database.db,
    registry: buildRegistry(),
    now: () => clock,
  });

  async function setup(ruleset: Ruleset = CALM, world: { era?: number; stability?: number } = {}) {
    await database.truncateAll();
    clearRulesetCache();
    await publishRuleset(database.db, ruleset, { notes: "test" });
    const [row] = await database.sql`
      insert into worlds (number, seed, current_year, era, era_started_year, knowledge, stability)
      values (1, 42, ${YEAR}, ${world.era ?? 1}, 1, 3, ${world.stability ?? 60}) returning id
    `;
    worldId = Number(row!.id);
    const [region] = await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered, food_reserve)
      values (${worldId}, 'Homeland', 'river_valley', 150, true, 100000) returning id
    `;
    homelandId = Number(region!.id);
  }
  /** `count` living characters who submitted `action`, each of their own lineage. */
  async function people(count: number, action: string, prefix = "Line", year = YEAR) {
    const tag = `${action}-${Math.random().toString(36).slice(2, 8)}`;
    const rows = await database.sql`
      with new_users as (
        insert into users (email)
        select ${tag} || n || '@example.com' from generate_series(1, ${count}) as n returning id
      ), new_lineages as (
        insert into lineages (user_id, name) select id, ${prefix} || ' ' || id from new_users returning id, name
      )
      insert into characters (lineage_id, world_id, region_id, born_year)
      select id, ${worldId}, ${homelandId}, 1 from new_lineages
      returning id, lineage_id
    `;
    const ids = rows.map((row) => Number(row.id));
    await database.sql`
      insert into actions (character_id, year, action_type, dilemma_answer)
      select id, ${year}, ${action}, null from unnest(${ids}::bigint[]) as id
    `;
    return rows.map((row) => ({ id: Number(row.id), lineageId: Number(row.lineage_id) }));
  }
  const entries = (kind?: string) =>
    kind
      ? database.sql`select * from chronicle_entries where kind = ${kind} order by id`
      : database.sql`select * from chronicle_entries order by id`;
  const counts = async () => ({
    entries: Number((await database.sql`select count(*) from chronicle_entries`)[0]!.count),
    monuments: Number((await database.sql`select count(*) from monuments`)[0]!.count),
    archives: Number((await database.sql`select count(*) from world_archives`)[0]!.count),
  });

  beforeAll(async () => {
    database = await createTestDatabase(databaseUrl!, "worker_chronicle");
  });
  afterAll(async () => {
    await database.destroy();
  });

  it("writes nothing for a year in which nothing happened but the oldest living", async () => {
    await setup();
    await people(5, "work");
    await resolveYear(deps(), worldId, YEAR);
    const rows = await entries();
    expect(rows.map((row) => row.kind)).toEqual(["notable_life"]);
    expect(rows[0]).toMatchObject({ event_ref: "oldest_living", year: YEAR });
    expect(rows[0]!.text).toMatch(/^Year 10: Line \d+ is now the oldest living, at 9 years\.$/);
    // The same holder next year: nothing more is written.
    await people(0, "work", "Line", YEAR + 1);
    await resolveYear(deps(), worldId, YEAR + 1);
    expect(await entries("notable_life")).toHaveLength(1);
  });

  it("records a die-off with the same calculation as the die-off's own record, and every death by name", async () => {
    await setup(DIE_OFF, { stability: 5 });
    await people(200, "work");
    await resolveYear(deps(), worldId, YEAR);
    const [event] = await database.sql`select * from attrition_events where year = ${YEAR}`;
    expect(event).toBeTruthy();
    const [dieOff] = await entries("die_off");
    const factors = event!.factors as {
      triggers: unknown[];
      living: number;
      deaths: number;
    };
    expect(dieOff!.data).toEqual({
      factors: factors.triggers,
      expectedToll: event!.expected_toll,
      luck: event!.luck,
      finalToll: event!.final_toll,
      living: factors.living,
      deaths: factors.deaths,
    });
    expect(dieOff!.text).toContain("brought on by unrest");

    const dead = await database.sql`
      select c.id, l.id as lineage_id, l.name from characters c join lineages l on l.id = c.lineage_id
      where c.died_year = ${YEAR}
    `;
    expect(dead.length).toBe(factors.deaths);
    const deaths = await entries("death");
    expect(deaths).toHaveLength(dead.length);
    const byRef = new Map(deaths.map((row) => [row.event_ref, row]));
    for (const person of dead) {
      const row = byRef.get(`c${person.id}`)!;
      expect(row.lineage_ids).toEqual([String(person.lineage_id)]);
      expect(row.text).toContain(person.name);
    }
  });

  it("keeps the name a lineage had that year, whatever it is called later", async () => {
    await setup(DIE_OFF, { stability: 5 });
    await people(60, "work", "Oldname");
    await resolveYear(deps(), worldId, YEAR);
    await database.sql`update lineages set name = 'Departed #' || id`;
    const deaths = await entries("death");
    expect(deaths.length).toBeGreaterThan(0);
    for (const row of deaths) expect(row.text).toMatch(/Oldname \d+ died of a die-off/);
  });

  it("leaves a monument for a cataclysm that takes more than a quarter, listing exactly the lineages lost, and none for a small one", async () => {
    // An extinction-level event takes well over a quarter.
    await setup(strikes({ minor: 0, major: 0 }));
    await people(300, "rest");
    await resolveYear(deps(), worldId, YEAR);
    const [struck] = await database.sql`select type, tier from cataclysms`;
    const [stone] = await database.sql`select * from monuments`;
    expect(stone).toBeTruthy();
    expect(stone!.event_ref).toBe(struck!.type);
    expect(stone!.toll_pct).toBeGreaterThan(RULESET_DEFAULTS.chronicle.monumentThreshold);
    const lost = await database.sql`
      select distinct lineage_id from characters where died_year = ${YEAR} and cause_of_death = ${struck!.type}
    `;
    expect([...(stone!.lineage_ids as string[])].map(Number).sort((a, b) => a - b)).toEqual(
      lost.map((row) => Number(row.lineage_id)).sort((a, b) => a - b),
    );
    expect(Number(stone!.region_id)).toBe(homelandId);
    expect(await entries("cataclysm")).toHaveLength(1);
    // The chronicle entry points at it.
    const page = await loadChronicle(database.db, { worldId, kind: "cataclysm" });
    expect(page.entries[0]!.monumentId).toBe(Number(stone!.id));

    // A minor one takes a few: an entry, and no monument.
    await setup(strikes({ minor: 1, major: 0 }));
    await people(300, "rest");
    await resolveYear(deps(), worldId, YEAR);
    expect(await entries("cataclysm")).toHaveLength(1);
    expect(await database.sql`select 1 from monuments`).toHaveLength(0);
  });

  it("credits a finished project to its builders, largest first, and names a discoverer", async () => {
    const FOUND: Ruleset = {
      ...CALM,
      stoneAge: { ...CALM.stoneAge, exploreDiscoveryChance: 1 },
    };
    await setup(FOUND, { era: 2 });
    const [project] = await database.sql`
      insert into projects (world_id, region_id, type, era_available, labour_required, progress)
      values (${worldId}, ${homelandId}, 'granary', 2, 6, 5) returning id
    `;
    const builders = await people(2, "build");
    const [donor] = await people(1, "work");
    await database.sql`
      insert into project_contributions (project_id, lineage_id, labour, gold, year) values
        (${project!.id}, ${donor!.lineageId}, 0, 5, ${YEAR - 1})
    `;
    await people(20, "explore");
    await resolveYear(deps(), worldId, YEAR);
    const [credit] = await entries("project_credit");
    expect(credit).toBeTruthy();
    expect(credit!.event_ref).toBe(`p${project!.id}`);
    const roll = (
      credit!.data as {
        builders: { lineageId: number; contribution: number; rank: number; name: string }[];
      }
    ).builders;
    expect(roll[0]).toMatchObject({ lineageId: donor!.lineageId, contribution: 5, rank: 1 });
    expect(
      roll
        .map((entry) => entry.lineageId)
        .slice(1)
        .sort(),
    ).toEqual(builders.map((builder) => builder.lineageId).sort());
    for (let index = 1; index < roll.length; index++) {
      expect(roll[index - 1]!.contribution).toBeGreaterThanOrEqual(roll[index]!.contribution);
    }
    expect(credit!.text).toContain(roll[0]!.name);
    expect((credit!.lineage_ids as string[]).length).toBe(3);

    const found = await entries("discovery");
    expect(found.length).toBeGreaterThan(0);
    for (const row of found) {
      expect((row.lineage_ids as string[]).length).toBe(1);
      expect(row.text).toMatch(/Line \d+ (made a discovery|found new land)\./);
    }
  });

  it("adds nothing when the same year is run again", async () => {
    await setup(DIE_OFF, { stability: 5 });
    await people(200, "work");
    await resolveYear(deps(), worldId, YEAR);
    const first = await counts();
    expect(first.entries).toBeGreaterThan(2);
    await resolveYear(deps(), worldId, YEAR);
    expect(await counts()).toEqual(first);
  });

  it("holds no action, dilemma answer or gold in any entry or monument", async () => {
    await setup(strikes({ minor: 0, major: 0 }), { era: 3 });
    const folk = await people(150, "explore");
    await database.sql`
      update actions set dilemma_answer = 'a' where character_id = any(${folk.map((person) => person.id)}::bigint[])
    `;
    await database.sql`update characters set gold = 7777`;
    await resolveYear(deps(), worldId, YEAR);
    const text = JSON.stringify([await entries(), await database.sql`select * from monuments`]);
    expect((await entries()).length).toBeGreaterThan(5);
    expect(text).not.toMatch(/action|dilemma|"gold"|amount|7777|explore/i);
  });

  it("archives a world when its last people die, once, with what it reached and what finished it", async () => {
    const DOOM: Ruleset = {
      ...strikes({ minor: 0, major: 0 }),
      cataclysm: {
        ...strikes({ minor: 0, major: 0 }).cataclysm,
        tiers: {
          ...CALM.cataclysm.tiers,
          minor: { ...CALM.cataclysm.tiers.minor, share: 0 },
          major: { ...CALM.cataclysm.tiers.major, share: 0 },
          extinction: { ...CALM.cataclysm.tiers.extinction, tollMin: 1, tollMax: 1 },
        },
      },
      risk: { ...CALM.risk, probabilityCap: 1 },
    };
    await setup(DOOM, { era: 4 });
    await people(30, "rest");
    const queued = await database.sql`
      with u as (insert into users (email) values ('waiting@example.com') returning id),
      l as (insert into lineages (user_id, name) select id, 'Waiting' from u returning id)
      insert into queue_entries (lineage_id, world_id, joined_at)
      select id, ${worldId}, ${clock.toISOString()} from l returning lineage_id
    `;
    await resolveYear(deps(), worldId, YEAR);
    const [ended] = await database.sql`select status from worlds where id = ${worldId}`;
    expect(ended!.status).toBe("ended");
    const rows = await database.sql`select * from world_archives`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      furthest_era: 4,
      years_lasted: YEAR,
      planets_settled: 0,
      planets_alive: 0,
      thousand_year: false,
    });
    expect(rows[0]!.cause).toBeTruthy();
    // A new world has begun in the Stone Age, with the queue carried over.
    const [next] =
      await database.sql`select id, era, current_year from worlds where status = 'active'`;
    expect(next).toMatchObject({ era: 1, current_year: 1 });
    expect(
      await database.sql`select 1 from queue_entries where world_id = ${next!.id} and lineage_id = ${queued[0]!.lineage_id}`,
    ).toHaveLength(1);
    // The hall shows the ended world at once, and not the one being lived.
    const hall = await loadHall(database.db);
    expect(hall.worlds.map((world) => world.number)).toEqual([1]);
    expect(hall.worlds[0]).toMatchObject({ yearsLasted: YEAR, furthestEraName: "Iron Age" });
    // Closing it again writes no second archive.
    await resolveYear(deps(), worldId, YEAR);
    expect((await counts()).archives).toBe(1);
  });
});
