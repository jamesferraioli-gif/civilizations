import {
  YEAR_RESOLVED_CHANNEL,
  clearRulesetCache,
  listActiveWorlds,
  publishRuleset,
} from "@civ/db";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import { RULESET_DEFAULTS, type Ruleset, killCharacters, registerStep } from "@civ/rules";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildRegistry } from "./registry";
import { type ResolveYearDeps, resolveYear } from "./resolve-year";

// Runs against a private database on a local Postgres: CI's service or Docker Compose.
const databaseUrl = process.env.DATABASE_URL;
const YEAR = 10;

/** No sickness and no cataclysms, so a test's year goes exactly as it sets it up. */
const QUIET: Ruleset = {
  ...RULESET_DEFAULTS,
  risk: { ...RULESET_DEFAULTS.risk, sicknessBaseChance: 0 },
  cataclysm: { ...RULESET_DEFAULTS.cataclysm, dailyChance: 0 },
};

describe.skipIf(!isLocalDatabase(databaseUrl))("the year's rules, through the worker", () => {
  let database: TestDatabase;
  let worldId: number;
  let homelandId: number;
  let clock: Date;

  // The registry the deployed worker runs.
  const deps = (overrides: Partial<ResolveYearDeps> = {}): ResolveYearDeps => ({
    db: database.db,
    registry: buildRegistry(),
    now: () => clock,
    ...overrides,
  });

  async function setup(ruleset: Ruleset, world: { seed?: number; reserve?: number } = {}) {
    await database.truncateAll();
    // Emptying the tables restarts their ids, so a remembered ruleset would be mistaken for this one.
    clearRulesetCache();
    await publishRuleset(database.db, ruleset, { notes: "test" });
    const [row] = await database.sql`
      insert into worlds (number, seed, current_year, knowledge, stability)
      values (1, ${world.seed ?? 42}, ${YEAR}, 3, 60) returning id
    `;
    worldId = Number(row!.id);
    const [region] = await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered, food_reserve)
      values (${worldId}, 'Homeland', 'river_valley', 150, true, ${world.reserve ?? 0}) returning id
    `;
    homelandId = Number(region!.id);
  }

  /** `count` living characters who all submitted `action` (or nothing, with that many misses already). */
  async function people(count: number, action: string | null, missedTurns = 0, prefix = "p") {
    const rows = await database.sql`
      with new_users as (
        insert into users (email)
        select ${prefix} || n || '-' || ${action ?? "none"} || '@example.com'
        from generate_series(1, ${count}) as n returning id
      ), new_lineages as (
        insert into lineages (user_id, name) select id, 'Line ' || id from new_users returning id
      )
      insert into characters (lineage_id, world_id, region_id, born_year, missed_turns)
      select id, ${worldId}, ${homelandId}, 1, ${missedTurns} from new_lineages
      returning id, lineage_id
    `;
    if (action) {
      await database.sql`
        insert into actions (character_id, year, action_type)
        select id, ${YEAR}, ${action} from unnest(${rows.map((row) => Number(row.id))}::bigint[]) as id
      `;
    }
    return rows.map((row) => Number(row.lineage_id));
  }

  async function queued(count: number, from: string) {
    const rows = await database.sql`
      with new_users as (
        insert into users (email)
        select 'queued' || n || '@example.com' from generate_series(1, ${count}) as n returning id
      ), new_lineages as (
        insert into lineages (user_id, name) select id, 'Queued ' || id from new_users returning id
      )
      insert into queue_entries (lineage_id, world_id, joined_at)
      select id, ${worldId}, ${from}::timestamptz + id * interval '1 second' from new_lineages
      returning lineage_id
    `;
    return rows.map((row) => Number(row.lineage_id)).sort((a, b) => a - b);
  }

  const summaryOf = async (year = YEAR, world = worldId) =>
    (
      await database.sql`
      select summary from year_results where world_id = ${world} and year = ${year}
    `
    )[0]!.summary;
  const worldRow = async (id = worldId) =>
    (await database.sql`select * from worlds where id = ${id}`)[0]!;

  beforeAll(async () => {
    database = await createTestDatabase(databaseUrl!, "worker_rules");
  });

  beforeEach(() => {
    clock = new Date("2026-12-10T00:00:05Z");
  });

  afterAll(async () => {
    await database.destroy();
  });

  describe("tally", () => {
    it("saves food, knowledge and stability, and publishes the totals", async () => {
      await setup(QUIET, { reserve: 4 });
      await people(10, "work");
      await people(4, "rest");
      await people(3, "build");
      // Three who submitted nothing play the default: Work.
      await people(3, null);

      const result = await resolveYear(deps(), worldId, YEAR);
      expect(result.status).toBe("resolved");

      // 13 work x 2 + 4 rest x 0.25 = 27 produced. 20 people eat 20. 4 + 27 - 20 = 11.
      const [region] =
        await database.sql`select food_reserve from regions where id = ${homelandId}`;
      expect(region!.food_reserve).toBe(11);
      expect(await worldRow()).toMatchObject({
        knowledge: 3,
        stability: 65,
        current_year: YEAR + 1,
      });
      expect((await summaryOf()).tally).toEqual({
        food: { produced: 27, needed: 20, shortfall: 0, reserve: 11 },
        knowledge: { discoveries: 0, gained: 0, total: 3 },
        labour: 3,
        stability: { before: 60, after: 65 },
      });
    });

    it("keeps part units of food, and records a shortfall with falling stability", async () => {
      await setup(QUIET, { reserve: 1.5 });
      await people(5, "rest");
      await people(5, "learn");
      await resolveYear(deps(), worldId, YEAR);

      // 5 x 0.25 = 1.25 produced, 10 needed, 1.5 in store: 7.25 short.
      const tally = (await summaryOf()).tally;
      expect(tally.food).toEqual({ produced: 1.25, needed: 10, shortfall: 7.25, reserve: 0 });
      // 60 - 40 x 7.25/10 = 31.
      expect((await worldRow()).stability).toBeCloseTo(31, 10);
    });

    it("turns discoveries into knowledge that is still there next year", async () => {
      await setup(
        { ...QUIET, stoneAge: { ...QUIET.stoneAge, exploreDiscoveryChance: 1 } },
        { reserve: 100 },
      );
      await people(6, "explore");
      await resolveYear(deps(), worldId, YEAR);
      expect((await worldRow()).knowledge).toBe(9);
      expect((await summaryOf()).tally.knowledge).toEqual({ discoveries: 6, gained: 6, total: 9 });
    });
  });

  describe("missed turns and neglect sickness", () => {
    it("adds a missed turn for those who submitted nothing, and none for those who did", async () => {
      await setup(QUIET);
      await people(3, "rest", 0, "acted");
      await people(3, null, 2, "missed");
      await resolveYear(deps(), worldId, YEAR);
      const rows = await database.sql`select missed_turns from characters order by id`;
      expect(rows.map((row) => row.missed_turns)).toEqual([0, 0, 0, 3, 3, 3]);
    });

    it("never makes a player who acts sick, and takes most of the long neglected", async () => {
      await setup({
        ...RULESET_DEFAULTS,
        cataclysm: { ...RULESET_DEFAULTS.cataclysm, dailyChance: 0 },
      });
      const acted = await people(200, "work", 0, "acted");
      // Seven misses already, so eight after this year: at the 90 percent cap.
      const neglected = await people(200, null, 7, "gone");
      // One miss after this year: 1 percent.
      const lapsed = await people(200, null, 0, "lapsed");

      const result = await resolveYear(deps(), worldId, YEAR);
      if (result.status !== "resolved") throw new Error("expected resolved");

      const dead = await database.sql`
        select lineage_id, cause_of_death from characters where died_year = ${YEAR}
      `;
      expect(dead.every((row) => row.cause_of_death === "sickness")).toBe(true);
      const count = (group: number[]) =>
        dead.filter((row) => group.includes(Number(row.lineage_id))).length;
      expect(count(acted)).toBe(0);
      expect(count(neglected)).toBeGreaterThan(165);
      expect(count(neglected)).toBeLessThan(195);
      expect(count(lapsed)).toBeLessThan(10);

      const summary = await summaryOf();
      expect(summary.sickness).toEqual({ atRisk: 400, deaths: dead.length });
      expect(summary.deathsByCause).toEqual({ sickness: dead.length });
      // The dead rejoin the queue.
      expect(await database.sql`select id from queue_entries`).toHaveLength(dead.length);
    });
  });

  describe("cataclysm", () => {
    const CERTAIN: Ruleset = {
      ...RULESET_DEFAULTS,
      risk: { ...RULESET_DEFAULTS.risk, sicknessBaseChance: 0 },
      cataclysm: { ...RULESET_DEFAULTS.cataclysm, dailyChance: 1 },
    };

    it("strikes, takes about its toll, damages stored food, and is published afterwards", async () => {
      await setup(CERTAIN, { reserve: 500 });
      await people(300, "work");

      const result = await resolveYear(deps(), worldId, YEAR);
      if (result.status !== "resolved") throw new Error("expected resolved");

      const summary = await summaryOf();
      const event = summary.cataclysm;
      expect(["minor", "major", "extinction"]).toContain(event.tier);
      expect([
        "megadrought",
        "great_flood",
        "earthquake",
        "volcanic_winter",
        "ice_age",
        "meteor_impact",
      ]).toContain(event.type);
      expect(event).toMatchObject({ living: 300, deaths: result.deaths });
      expect(event.expectedDeaths).toBeCloseTo(event.toll * 300, 8);
      // Near the toll, not exactly on it.
      expect(Math.abs(result.deaths - event.expectedDeaths)).toBeLessThan(40);
      expect(result.deaths).toBeGreaterThan(0);

      const dead =
        await database.sql`select cause_of_death from characters where died_year = ${YEAR}`;
      expect(dead).toHaveLength(result.deaths);
      expect(dead.every((row) => row.cause_of_death === event.type)).toBe(true);
      expect(summary.deathsByCause).toEqual({ [event.type]: result.deaths });
      expect((await worldRow()).last_cataclysm_year).toBe(YEAR);

      // 500 + 600 - 300 = 800 before it struck.
      const [region] =
        await database.sql`select food_reserve from regions where id = ${homelandId}`;
      if (event.foodDamaged) expect(region!.food_reserve).toBeCloseTo(800 * (1 - event.toll), 6);
      else expect(region!.food_reserve).toBe(800);
    });

    it("cannot strike again for 30 years, even at certain odds", async () => {
      await setup(CERTAIN, { reserve: 100_000 });
      await people(40, "work");
      const struck: number[] = [];
      for (let year = YEAR; year < YEAR + 33; year++) {
        const result = await resolveYear(deps(), worldId, year);
        if (result.status !== "resolved") throw new Error(`year ${year}: ${result.status}`);
        if (result.newWorldNumber !== null) throw new Error("the test world died out");
        if ((await summaryOf(year)).cataclysm) struck.push(year);
      }
      expect(struck).toEqual([YEAR, YEAR + 31]);
    });

    it("falls only on those who survived attrition", async () => {
      await setup(CERTAIN);
      const first = await people(50, "work", 0, "first");
      await people(50, "work", 0, "second");
      const registry = buildRegistry();
      registerStep(registry, "attrition", {
        name: "famine",
        run: (state) =>
          killCharacters(
            state,
            state.characters.slice(0, 50).map((entry) => entry.id),
            "famine",
          ),
      });
      await resolveYear(deps({ registry }), worldId, YEAR);

      const summary = await summaryOf();
      expect(summary.cataclysm.living).toBe(50);
      const famine = await database.sql`
        select lineage_id from characters where cause_of_death = 'famine'
      `;
      expect(famine.map((row) => Number(row.lineage_id)).sort((a, b) => a - b)).toEqual(first);
      expect(summary.deathsByCause.famine).toBe(50);
    });

    it("leaves no trace in a year without one", async () => {
      await setup(QUIET);
      await people(10, "work");
      await resolveYear(deps(), worldId, YEAR);
      expect((await summaryOf()).cataclysm).toBeUndefined();
      expect((await worldRow()).last_cataclysm_year).toBeNull();
    });
  });

  describe("world extinction", () => {
    /** Kills everyone alive at the start of the year. */
    const wipeOut = () => {
      const registry = buildRegistry();
      registerStep(registry, "attrition", {
        name: "plague",
        run: (state) =>
          killCharacters(
            state,
            state.characters.map((entry) => entry.id),
            "plague",
          ),
      });
      return registry;
    };

    it("closes the world with a final record and opens the next, with everyone in the queue", async () => {
      await setup(QUIET);
      const living = await people(12, "work");
      const waiting = await queued(5, "2026-12-01T00:00:00Z");

      const received: string[] = [];
      const listener = postgres(database.url, { max: 1 });
      try {
        await listener.listen(YEAR_RESOLVED_CHANNEL, (payload) => received.push(payload));
        const result = await resolveYear(deps({ registry: wipeOut() }), worldId, YEAR);
        expect(result).toMatchObject({
          status: "resolved",
          deaths: 12,
          births: 0,
          living: 0,
          newWorldNumber: 2,
        });
        await new Promise((resolve) => setTimeout(resolve, 200));
        expect(JSON.parse(received[0]!)).toEqual({
          worldId,
          year: YEAR,
          nextYear: 1,
          worldEnded: true,
        });
      } finally {
        await listener.end();
      }

      // The old world: ended, on its last year, with a final record.
      const ended = await worldRow();
      expect(ended).toMatchObject({ status: "ended", current_year: YEAR, number: 1 });
      expect(new Date(ended.ended_at).toISOString()).toBe(clock.toISOString());
      expect(ended.final_record).toEqual({
        yearsLasted: YEAR,
        furthestEra: 1,
        cause: "plague",
        lastPopulation: 12,
        knowledge: 3,
      });
      const summary = await summaryOf();
      expect(summary.worldEnded).toEqual(ended.final_record);
      expect(summary.population).toEqual({ start: 12, deaths: 12, births: 0, end: 0 });
      expect((await database.sql`select status from tick_runs`)[0]!.status).toBe("finished");

      // The new world: number 2, year 1, the Stone Age, an untouched homeland.
      const worlds = await database.sql`select * from worlds order by number`;
      expect(worlds).toHaveLength(2);
      const fresh = worlds[1]!;
      expect(fresh).toMatchObject({
        number: 2,
        status: "active",
        current_year: 1,
        era: 1,
        knowledge: 0,
        stability: 100,
        last_cataclysm_year: null,
      });
      expect(Number(fresh.seed)).not.toBe(42);
      const regions = await database.sql`select * from regions where world_id = ${fresh.id}`;
      expect(regions).toHaveLength(1);
      expect(regions[0]).toMatchObject({ name: "Homeland", discovered: true, food_reserve: 0 });

      // Everyone is in the new world's queue: those already waiting first, in
      // order, then the dead. Nobody was born in the year the world ended.
      const queue = await database.sql`
        select lineage_id, world_id, projected_birth_year from queue_entries order by joined_at, id
      `;
      expect(queue.map((row) => Number(row.lineage_id))).toEqual([...waiting, ...living]);
      expect(queue.every((row) => Number(row.world_id) === Number(fresh.id))).toBe(true);
      // The founding band of the new world is born when its first year resolves.
      expect(queue.every((row) => row.projected_birth_year === 1)).toBe(true);
      expect(await database.sql`select id from characters where died_year is null`).toHaveLength(0);
      expect((await database.sql`select lives from lineages`).every((row) => row.lives === 0)).toBe(
        true,
      );
    });

    it("changes nothing if the ended year is run again, and the new world then plays on", async () => {
      await setup(QUIET);
      await people(3, "work");
      await queued(30, "2026-12-01T00:00:00Z");
      await resolveYear(deps({ registry: wipeOut() }), worldId, YEAR);

      expect(await resolveYear(deps(), worldId, YEAR)).toMatchObject({ status: "not_resolvable" });
      expect(await database.sql`select id from worlds`).toHaveLength(2);

      const [active] = await listActiveWorlds(database.db);
      expect(active).toMatchObject({ number: 2, year: 1, yearStartedAt: clock });

      clock = new Date("2026-12-11T00:00:05Z");
      const first = await resolveYear(deps(), active!.id, 1);
      // The founding band: twenty at once, the longest waiting first.
      expect(first).toMatchObject({
        status: "resolved",
        births: 20,
        living: 20,
        newWorldNumber: null,
      });
      const born = await database.sql`
        select world_id, born_year from characters where died_year is null
      `;
      expect(born.every((row) => Number(row.world_id) === active!.id && row.born_year === 1)).toBe(
        true,
      );
      expect(await database.sql`select id from queue_entries`).toHaveLength(13);
    });

    it("gives the same new world on a replay", async () => {
      const seeds: number[] = [];
      for (let run = 0; run < 2; run++) {
        await setup(QUIET, { seed: 9001 });
        await people(4, "work");
        await resolveYear(deps({ registry: wipeOut() }), worldId, YEAR);
        seeds.push(Number((await database.sql`select seed from worlds where number = 2`)[0]!.seed));
      }
      expect(seeds[0]).toBe(seeds[1]);
    });

    it("does not end a world that still has someone left", async () => {
      await setup(QUIET);
      await people(5, "work");
      const registry = buildRegistry();
      registerStep(registry, "attrition", {
        name: "plague",
        run: (state) =>
          killCharacters(
            state,
            state.characters.slice(1).map((entry) => entry.id),
            "plague",
          ),
      });
      const result = await resolveYear(deps({ registry }), worldId, YEAR);
      expect(result).toMatchObject({ deaths: 4, living: 1, newWorldNumber: null });
      expect(await worldRow()).toMatchObject({ status: "active", current_year: YEAR + 1 });
    });

    it("does not treat a new world that nobody has been born into as extinct", async () => {
      await setup(QUIET);
      const result = await resolveYear(deps(), worldId, YEAR);
      expect(result).toMatchObject({ status: "resolved", living: 0, newWorldNumber: null });
      expect(await worldRow()).toMatchObject({ status: "active", current_year: YEAR + 1 });
      expect(await database.sql`select id from worlds`).toHaveLength(1);
    });
  });
});
