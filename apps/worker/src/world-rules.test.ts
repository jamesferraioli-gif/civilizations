import {
  YEAR_RESOLVED_CHANNEL,
  loadDashboard,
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

/**
 * The deployed rules with attrition switched off, for tests of other rules: a
 * crowded or hungry test world would otherwise lose people to it. Attrition has
 * its own tests below, with its triggers on.
 */
const NO_TRIGGER = { baseChance: 0, growth: 0, maxChance: 0 };
const RULES: Ruleset = {
  ...RULESET_DEFAULTS,
  attrition: {
    ...RULESET_DEFAULTS.attrition,
    triggers: {
      era_transition: NO_TRIGGER,
      skill_out_of_band: NO_TRIGGER,
      food_shortage_or_surplus: NO_TRIGGER,
      density: NO_TRIGGER,
      low_stability: NO_TRIGGER,
    },
    // Hunger kills in its own tests (packages/rules hard-times.test.ts).
    starvationShare: 0,
  },
  // Births and stability in hard times have their own tests in the rules package.
  births: { ...RULESET_DEFAULTS.births, shortfallBirthShare: 1, unrestBirthShare: 1 },
  stability: {
    ...RULESET_DEFAULTS.stability,
    missedTurnPenalty: 0,
    crowdingPenalty: 0,
    surplusPenalty: 0,
  },
};

/** No sickness and no cataclysms, so a test's year goes exactly as it sets it up. */
const QUIET: Ruleset = {
  ...RULES,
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

      // 13 work x 2 + 4 rest x 0.25 = 27 produced. 20 people eat 20, and the three
      // builders use 1.5 more. 4 + 27 - 20 - 1.5 = 9.5.
      const [region] =
        await database.sql`select food_reserve from regions where id = ${homelandId}`;
      expect(region!.food_reserve).toBe(9.5);
      expect(await worldRow()).toMatchObject({
        knowledge: 3,
        // A small tribal council recovers half as fast again: 60 + 5 x 1.5.
        stability: 67.5,
        current_year: YEAR + 1,
      });
      expect((await summaryOf()).tally).toEqual({
        food: {
          produced: 27,
          effortCost: 1.5,
          consumed: 20,
          shortfall: 0,
          spoiled: 0,
          reserve: 9.5,
          outputMultiplier: 1,
          workMultiplier: 1,
        },
        knowledge: { discoveries: 0, gained: 0, total: 3 },
        // No project exists to take the labour.
        labour: { total: 3, unspent: 3 },
        // One region, so there is nothing to share food between.
        shared: false,
        stability: {
          before: 60,
          after: 67.5,
          changes: { hunger: 0, missedTurns: 0, crowding: 0, surplus: 0, recovery: 7.5 },
        },
        // 9.5 in store would not feed 20 people for a year.
        indicators: { foodReserveLow: true },
      });
    });

    it("keeps part units of food, and records a shortfall with falling stability", async () => {
      await setup(QUIET, { reserve: 1.5 });
      await people(5, "rest");
      await people(5, "learn");
      await resolveYear(deps(), worldId, YEAR);

      // 5 x 0.25 = 1.25 produced. 10 eaten and 2.5 used by the learners: 12.5 needed,
      // 1.5 in store: 9.75 short.
      const tally = (await summaryOf()).tally;
      expect(tally.food).toMatchObject({
        produced: 1.25,
        effortCost: 2.5,
        consumed: 10,
        shortfall: 9.75,
        reserve: 0,
      });
      expect(tally.indicators).toEqual({ foodReserveLow: true });
      // 60 - 40 x 9.75/12.5 = 28.8.
      expect((await worldRow()).stability).toBeCloseTo(28.8, 10);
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

    it("leaves a player who submitted on 0 even if their count was somehow not cleared", async () => {
      await setup(QUIET);
      // An action row with a stale count: the resolver goes by the action.
      await people(2, "rest", 5, "stale");
      await resolveYear(deps(), worldId, YEAR);
      const rows = await database.sql`select missed_turns from characters order by id`;
      expect(rows.map((row) => row.missed_turns)).toEqual([0, 0]);
    });

    it("does not double-count a miss when a failed year is run again", async () => {
      await setup(QUIET);
      await people(2, null, 1, "missed");
      let broken = true;
      const registry = buildRegistry();
      registerStep(registry, "goldAndPublish", {
        name: "fails once",
        run: (state) => {
          if (broken) throw new Error("not yet");
          return state;
        },
      });
      expect((await resolveYear(deps({ registry }), worldId, YEAR)).status).toBe("failed");
      const during = await database.sql`select missed_turns from characters order by id`;
      expect(during.map((row) => row.missed_turns)).toEqual([1, 1]);

      broken = false;
      expect((await resolveYear(deps({ registry }), worldId, YEAR)).status).toBe("resolved");
      const after = await database.sql`select missed_turns from characters order by id`;
      expect(after.map((row) => row.missed_turns)).toEqual([2, 2]);
    });

    it("gives the same sickness deaths on a replay", async () => {
      const dead: number[][] = [];
      for (let run = 0; run < 2; run++) {
        await setup({
          ...RULES,
          cataclysm: { ...RULESET_DEFAULTS.cataclysm, dailyChance: 0 },
        });
        await people(300, null, 4, "gone");
        await resolveYear(deps(), worldId, YEAR);
        const rows = await database.sql`
          select lineage_id from characters where died_year = ${YEAR} order by lineage_id
        `;
        dead.push(rows.map((row) => Number(row.lineage_id)));
      }
      expect(dead[0]!.length).toBeGreaterThan(20);
      expect(dead[1]).toEqual(dead[0]);
    });

    it("never makes a player who acts sick, and takes most of the long neglected", async () => {
      await setup({
        ...RULES,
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
      ...RULES,
      risk: { ...RULESET_DEFAULTS.risk, sicknessBaseChance: 0 },
      cataclysm: { ...RULESET_DEFAULTS.cataclysm, dailyChance: 1 },
    };

    it("strikes, takes about its toll, stores a record, and is published afterwards", async () => {
      await setup(CERTAIN, { reserve: 500 });
      await people(300, "work");

      const result = await resolveYear(deps(), worldId, YEAR);
      if (result.status !== "resolved") throw new Error("expected resolved");

      const summary = await summaryOf();
      const event = summary.cataclysm;
      expect(event).toMatchObject({ cause: "cataclysm", living: 300, deaths: result.deaths });
      expect(event.expectedDeaths).toBeCloseTo(event.toll * 300, 8);
      // Each person has their own die, so the count is near the toll, not exactly on it.
      expect(Math.abs(result.deaths - event.expectedDeaths)).toBeLessThan(40);
      expect(result.deaths).toBeGreaterThan(0);

      const dead =
        await database.sql`select cause_of_death from characters where died_year = ${YEAR}`;
      expect(dead).toHaveLength(result.deaths);
      expect(dead.every((row) => row.cause_of_death === event.type)).toBe(true);
      expect(summary.deathsByCause).toEqual({ [event.type]: result.deaths });

      // The record in the cataclysms table.
      const records = await database.sql`select * from cataclysms`;
      expect(records).toHaveLength(1);
      const record = records[0]!;
      expect(["minor", "major", "extinction"]).toContain(record.tier);
      expect([
        "megadrought",
        "great_flood",
        "earthquake",
        "volcanic_winter",
        "ice_age",
        "meteor_impact",
      ]).toContain(record.type);
      expect(record).toMatchObject({
        year: YEAR,
        tier: event.tier,
        type: event.type,
        toll_pct: event.toll,
        effect_years: event.effectYears,
      });
      expect(Number(record.world_id)).toBe(worldId);
      expect(record.region_ids.map(Number)).toEqual([homelandId]);
      const ranges = { minor: [1, 1], major: [2, 4], extinction: [5, 8] } as const;
      const [low, high] = ranges[record.tier as keyof typeof ranges];
      expect(record.effect_years).toBeGreaterThanOrEqual(low);
      expect(record.effect_years).toBeLessThanOrEqual(high);

      // The lasting effect is stored on the world.
      const world = await worldRow();
      expect(world.last_cataclysm_year).toBe(YEAR);
      expect(world.output_penalty_until_year).toBe(YEAR + record.effect_years);
      expect(world.output_multiplier).toBeLessThan(1);
    });

    it("reduces food output for the years of its effect, then lets it recover", async () => {
      await setup(QUIET, { reserve: 0 });
      await people(10, "work");
      // A major cataclysm struck last year: output at 0.65 for this year and the next.
      await database.sql`
        update worlds set output_multiplier = 0.65, output_penalty_until_year = ${YEAR + 1},
                          last_cataclysm_year = ${YEAR - 1}
      `;
      const produced: number[] = [];
      for (let year = YEAR; year < YEAR + 3; year++) {
        await database.sql`
          insert into actions (character_id, year, action_type)
          select id, ${year}, 'work' from characters where died_year is null
          on conflict do nothing
        `;
        await resolveYear(deps(), worldId, year);
        produced.push((await summaryOf(year)).tally.food.produced);
      }
      // 10 workers x 2 = 20 normally. 13 while the effect lasts.
      expect(produced).toEqual([13, 13, 20]);
    });

    it("cannot strike in the 29 years after one, and can in the thirtieth", async () => {
      await setup(CERTAIN, { reserve: 100_000 });
      await people(60, "work");
      const struck: number[] = [];
      for (let year = YEAR; year < YEAR + 32; year++) {
        await database.sql`
          insert into actions (character_id, year, action_type)
          select id, ${year}, 'work' from characters where died_year is null
          on conflict do nothing
        `;
        const result = await resolveYear(deps(), worldId, year);
        if (result.status !== "resolved") throw new Error(`year ${year}: ${result.status}`);
        if (result.newWorldNumber !== null) throw new Error("the test world died out");
        if ((await summaryOf(year)).cataclysm) struck.push(year);
      }
      expect(struck).toEqual([YEAR, YEAR + 30]);
      expect(
        (await database.sql`select year from cataclysms order by year`).map((row) => row.year),
      ).toEqual([YEAR, YEAR + 30]);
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
      expect(await database.sql`select id from cataclysms`).toHaveLength(0);
    });
  });

  describe("attrition", () => {
    /** Unrest that always fires, a cataclysm every year, and nothing else. */
    const UNREST_AND_DISASTER: Ruleset = {
      ...RULES,
      risk: { ...RULESET_DEFAULTS.risk, sicknessBaseChance: 0 },
      cataclysm: { ...RULESET_DEFAULTS.cataclysm, dailyChance: 1 },
      attrition: {
        ...RULES.attrition,
        stabilityFloor: 100,
        triggers: {
          ...RULES.attrition.triggers,
          low_stability: { baseChance: 1, growth: 0, maxChance: 1 },
        },
      },
    };

    it("takes its die-off first, then the cataclysm falls on whoever is left", async () => {
      await setup(UNREST_AND_DISASTER, { reserve: 500 });
      await people(300, "work");
      const result = await resolveYear(deps(), worldId, YEAR);
      expect(result).toMatchObject({ status: "resolved" });

      const [event] =
        await database.sql`select * from attrition_events where world_id = ${worldId}`;
      expect(event).toMatchObject({ year: YEAR });
      expect(event!.final_toll).toBeLessThanOrEqual(0.75);
      expect(event!.luck).toBeGreaterThanOrEqual(0.6);
      expect(event!.luck).toBeLessThanOrEqual(1.4);
      const fired = (event!.triggers as { trigger: string; fired: boolean }[]).filter(
        (t) => t.fired,
      );
      expect(fired.map((t) => t.trigger)).toEqual(["low_stability"]);

      const byCause = await database.sql`
        select cause_of_death, count(*)::int as n from characters
        where died_year = ${YEAR} group by cause_of_death
      `;
      const attritionDead = byCause.find((row) => row.cause_of_death === "attrition")?.n ?? 0;
      expect(attritionDead).toBeGreaterThan(0);
      expect(attritionDead).toBe(event!.factors.deaths);

      // The cataclysm scored only the survivors of attrition.
      const summary = await summaryOf();
      expect(summary.cataclysm.living).toBe(300 - attritionDead);
      expect(summary.attrition).toMatchObject({ fired: ["low_stability"], deaths: attritionDead });
      // Published: levels and reasons, never a chance or a roll.
      expect(JSON.stringify(summary.attrition)).not.toMatch(/chance|roll|selections/);
    });

    it("saves the same die-off, and the same dead, when the world is played again", async () => {
      const runs: unknown[] = [];
      for (let run = 0; run < 2; run++) {
        await setup(UNREST_AND_DISASTER, { reserve: 500, seed: 7 });
        await people(200, "work");
        await resolveYear(deps(), worldId, YEAR);
        const [event] = await database.sql`
          select triggers, expected_toll, luck, final_toll, factors from attrition_events
        `;
        const dead = await database.sql`
          select lineage_id, cause_of_death from characters where died_year = ${YEAR} order by lineage_id
        `;
        runs.push({ event, dead: dead.map((row) => [Number(row.lineage_id), row.cause_of_death]) });
      }
      expect(runs[1]).toEqual(runs[0]);
      // A second run of the same year does nothing at all.
      expect(await resolveYear(deps(), worldId, YEAR)).toMatchObject({
        status: "already_finished",
      });
      expect(await database.sql`select id from attrition_events`).toHaveLength(1);
    });

    it("lets a hungry world lose people to famine, with the risk published beforehand", async () => {
      await setup({
        ...RULESET_DEFAULTS,
        risk: { ...RULESET_DEFAULTS.risk, sicknessBaseChance: 0 },
        cataclysm: { ...RULESET_DEFAULTS.cataclysm, dailyChance: 0 },
      });
      // Everyone rests: a quarter of the food they eat. No food in store.
      await people(100, "rest");
      const result = await resolveYear(deps(), worldId, YEAR);
      expect(result).toMatchObject({ status: "resolved" });
      const summary = await summaryOf();
      const famine = summary.attrition.risks.find(
        (risk: { trigger: string }) => risk.trigger === "food_shortage_or_surplus",
      );
      // Far enough out of balance for the fourth level.
      expect(famine).toMatchObject({ level: "severe" });
      expect(famine.reason).toMatch(/famine risk severe$/);
      expect(summary.attrition.levels).toMatchObject({
        food_shortage_or_surplus: "severe",
        density: "low",
      });
    });

    it("starves a share of a hungry world for certain, and has no births that year", async () => {
      await setup({
        ...RULESET_DEFAULTS,
        risk: { ...RULESET_DEFAULTS.risk, sicknessBaseChance: 0 },
        cataclysm: { ...RULESET_DEFAULTS.cataclysm, dailyChance: 0 },
      });
      // 100 rest: 25 food grown, 100 eaten, nothing in store. 75% missing: about 25 starve.
      await people(100, "rest");
      await queued(10, "2026-12-01T00:00:00Z");
      const result = await resolveYear(deps(), worldId, YEAR);
      expect(result).toMatchObject({ status: "resolved", births: 0 });
      const [row] = await database.sql`
        select count(*)::int as n from characters
        where died_year = ${YEAR} and cause_of_death = 'starvation'
      `;
      expect(row!.n).toBeGreaterThanOrEqual(24);
      expect(row!.n).toBeLessThanOrEqual(25);
      const summary = await summaryOf();
      expect(summary.starvation).toMatchObject({ deaths: row!.n });
      expect(summary.deathsByCause.starvation).toBe(row!.n);
      // The year explains itself from these totals.
      expect(summary.births.heldBack).toBe("famine");
      expect(summary.tally.stability.changes.hunger).toBeLessThan(0);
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

    describe("the size of the world that opens next", () => {
      /** A small ordinary world, so a test can outgrow it: 10 alive at most, room for 4. */
      const SMALL: Ruleset = {
        ...QUIET,
        births: { ...QUIET.births, populationCapByEra: { "1": 10 } },
        world: { ...QUIET.world, homelandCapacity: 4 },
      };
      const opened = async () => {
        const [fresh] = await database.sql`
          select w.id, w.sized_for, r.capacity
          from worlds w join regions r on r.world_id = w.id
          where w.status = 'active'
        `;
        return fresh!;
      };

      it("is sized for the people playing when there are more than a world holds", async () => {
        await setup(SMALL);
        await people(12, "work");
        await queued(13, "2026-12-01T00:00:00Z");
        await resolveYear(deps({ registry: wipeOut() }), worldId, YEAR);

        // 25 people: the cap is 25, not 10, and the land grows by the same ratio.
        const fresh = await opened();
        expect(fresh.sized_for).toBe(25);
        expect(fresh.capacity).toBe(10);
        const dashboard = await loadDashboard(database.db, SMALL, 3);
        expect(dashboard!.population.cap).toBe(25);
      });

      it("lets all of them back in, at the pace a world is first populated", async () => {
        await setup(SMALL);
        await people(12, "work");
        await queued(13, "2026-12-01T00:00:00Z");
        await resolveYear(deps({ registry: wipeOut() }), worldId, YEAR);
        const fresh = await opened();
        const living = async () => {
          const [row] = await database.sql`
            select count(*)::int as n from characters
            where world_id = ${fresh.id} and died_year is null
          `;
          return Number(row!.n);
        };
        const sizes: number[] = [];
        for (let year = 1; year <= 12 && (await living()) < 25; year++) {
          await database.sql`
            insert into actions (character_id, year, action_type)
            select id, ${year}, 'work' from characters
            where world_id = ${fresh.id} and died_year is null
          `;
          await database.sql`update regions set food_reserve = 500 where world_id = ${fresh.id}`;
          await resolveYear(deps(), Number(fresh.id), year);
          sizes.push(await living());
        }
        // Past the ordinary cap of 10, and on to everyone.
        expect(sizes.at(-1)).toBe(25);
        // Never all at once: the founding band first, then a share more each year.
        expect(sizes[0]).toBeLessThan(25);
        expect(sizes.length).toBeGreaterThan(1);
      });

      it("stays the ordinary size when fewer people are playing than a world holds", async () => {
        await setup(SMALL);
        await people(6, "work");
        await resolveYear(deps({ registry: wipeOut() }), worldId, YEAR);
        const fresh = await opened();
        expect(fresh.sized_for).toBe(6);
        expect(fresh.capacity).toBe(4);
        const dashboard = await loadDashboard(database.db, SMALL, 3);
        expect(dashboard!.population.cap).toBe(10);
      });

      it("counts people only: computer-run lineages do not make the world larger", async () => {
        await setup(SMALL);
        await people(6, "work");
        await people(30, "work", 0, "bot");
        await database.sql`
          update lineages set is_bot = true
          where user_id in (select id from users where email like 'bot%')
        `;
        await resolveYear(deps({ registry: wipeOut() }), worldId, YEAR);
        const fresh = await opened();
        expect(fresh.sized_for).toBe(6);
        expect(fresh.capacity).toBe(4);
      });
    });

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
        years_lasted: YEAR,
        furthest_era: 1,
        cause: "plague",
        last_population: 12,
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

    it("carries every queue entry over once, in the same order, with foresight cleared", async () => {
      await setup(QUIET);
      await people(4, "work");
      const waiting = await queued(40, "2026-12-01T00:00:00Z");
      await database.sql`update queue_entries set foresight = 0.7, projected_birth_year = 99`;
      const before = await database.sql`
        select id, lineage_id, joined_at from queue_entries order by joined_at, id
      `;

      await resolveYear(deps({ registry: wipeOut() }), worldId, YEAR);

      const [fresh] = await database.sql`select id from worlds where status = 'active'`;
      const after = await database.sql`
        select id, lineage_id, joined_at, world_id, foresight from queue_entries order by joined_at, id
      `;
      // The same rows, moved: same ids, same joining times, same order. Then the four dead.
      expect(after.slice(0, 40).map((row) => [row.id, row.lineage_id, row.joined_at])).toEqual(
        before.map((row) => [row.id, row.lineage_id, row.joined_at]),
      );
      expect(after.slice(0, 40).map((row) => Number(row.lineage_id))).toEqual(waiting);
      expect(after).toHaveLength(44);
      expect(new Set(after.map((row) => row.lineage_id)).size).toBe(44);
      expect(after.every((row) => row.world_id === fresh!.id && row.foresight === 0)).toBe(true);
      expect(
        await database.sql`select id from queue_entries where world_id = ${worldId}`,
      ).toHaveLength(0);
    });

    it("ends a world of five through the same toll as any other: no small-world exception", async () => {
      // A toll of everyone, with the cap lifted so it can take all five.
      const total: Ruleset = {
        ...RULES,
        risk: { ...RULESET_DEFAULTS.risk, sicknessBaseChance: 0, probabilityCap: 1 },
        cataclysm: {
          ...RULESET_DEFAULTS.cataclysm,
          dailyChance: 1,
          tiers: {
            minor: { ...RULESET_DEFAULTS.cataclysm.tiers.minor, tollMin: 1, tollMax: 1 },
            major: { ...RULESET_DEFAULTS.cataclysm.tiers.major, tollMin: 1, tollMax: 1 },
            extinction: { ...RULESET_DEFAULTS.cataclysm.tiers.extinction, tollMin: 1, tollMax: 1 },
          },
          // Whichever event it is, it falls on everyone alike.
          events: Object.fromEntries(
            Object.entries(RULESET_DEFAULTS.cataclysm.events).map(([id, event]) => [
              id,
              { ...event, tollFactor: 1, densityWeight: 0, tradeWeight: 0 },
            ]),
          ) as Ruleset["cataclysm"]["events"],
        },
      };
      await setup(total);
      await people(5, "work");
      // The deployed registry and nothing else: the ordinary cataclysm path.
      const result = await resolveYear(deps(), worldId, YEAR);
      expect(result).toMatchObject({ status: "resolved", deaths: 5, living: 0, newWorldNumber: 2 });

      const ended = await worldRow();
      expect(ended.status).toBe("ended");
      // What finished it is named: the cataclysm's type.
      const [record] = await database.sql`select type, toll_pct from cataclysms`;
      expect(record!.toll_pct).toBe(1);
      expect(ended.final_record).toMatchObject({ years_lasted: YEAR, cause: record!.type });
    });

    it("names sickness as the cause when neglect took the last of them", async () => {
      await setup({
        ...RULES,
        risk: { ...RULESET_DEFAULTS.risk, sicknessBaseChance: 1, probabilityCap: 1 },
        cataclysm: { ...RULESET_DEFAULTS.cataclysm, dailyChance: 0 },
      });
      await people(3, null, 2);
      const result = await resolveYear(deps(), worldId, YEAR);
      expect(result).toMatchObject({ deaths: 3, newWorldNumber: 2 });
      expect((await worldRow()).final_record).toMatchObject({ cause: "sickness" });
    });

    it("records the furthest era a world reached, even if it had fallen back since", async () => {
      await setup(QUIET);
      await people(2, "work");
      // The world once reached the third era, and is back in the second.
      await database.sql`update worlds set era = 2`;
      await database.sql`
        insert into year_results (world_id, year, summary)
        values (${worldId}, ${YEAR - 1}, '{"era": 3}'::jsonb)
      `;
      await resolveYear(deps({ registry: wipeOut() }), worldId, YEAR);
      expect((await worldRow()).final_record).toMatchObject({ furthest_era: 3 });
      expect((await summaryOf()).era).toBe(2);
    });

    it("leaves the old world's results and characters readable and unchanged", async () => {
      await setup(QUIET);
      await people(6, "work");
      await queued(25, "2026-12-01T00:00:00Z");
      await resolveYear(deps({ registry: wipeOut() }), worldId, YEAR);
      const old = async () => ({
        results:
          await database.sql`select * from year_results where world_id = ${worldId} order by id`,
        characters:
          await database.sql`select * from characters where world_id = ${worldId} order by id`,
        world: await database.sql`select * from worlds where id = ${worldId}`,
        ticks: await database.sql`select * from tick_runs where world_id = ${worldId} order by id`,
      });
      const atTheEnd = await old();
      expect(atTheEnd.characters).toHaveLength(6);
      expect(atTheEnd.results).toHaveLength(1);

      // The new world plays three years.
      const [active] = await listActiveWorlds(database.db);
      for (let year = 1; year <= 3; year++) {
        clock = new Date(clock.getTime() + 24 * 60 * 60 * 1000);
        expect((await resolveYear(deps(), active!.id, year)).status).toBe("resolved");
      }
      expect(await old()).toEqual(atTheEnd);
    });

    it("changes nothing if the ended year is run again, and the new world then plays on", async () => {
      await setup(QUIET);
      await people(3, "work");
      await queued(30, "2026-12-01T00:00:00Z");
      await resolveYear(deps({ registry: wipeOut() }), worldId, YEAR);

      // The same tick again, twice: still exactly one new world.
      for (let again = 0; again < 2; again++) {
        expect(await resolveYear(deps({ registry: wipeOut() }), worldId, YEAR)).toMatchObject({
          status: "not_resolvable",
        });
      }
      expect(await database.sql`select id from worlds`).toHaveLength(2);
      expect(await database.sql`select id from worlds where status = 'active'`).toHaveLength(1);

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
