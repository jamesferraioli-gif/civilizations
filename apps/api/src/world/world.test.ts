import { AUTH, yearDeadline } from "@civ/config";
import { createSession, findOrCreateUser } from "@civ/db";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import { RULESET_DEFAULTS } from "@civ/rules";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../app";

// Runs against a private database on a local Postgres: CI's service or Docker Compose.
const databaseUrl = process.env.DATABASE_URL;
const at = (iso: string) => new Date(iso);
const YEAR = 10;

describe.skipIf(!isLocalDatabase(databaseUrl))("the world's screens", () => {
  let database: TestDatabase;
  let app: FastifyInstance;
  let clock: Date;
  let worldId: number;
  let homelandId: number;

  interface Player {
    cookie: string;
    lineageId: number;
    userId: number;
  }

  async function user(name: string, withLineage = true): Promise<Player> {
    const found = await findOrCreateUser(database.db, { email: `${name}@example.com` });
    if (found.status !== "ok") throw new Error("could not create user");
    const token = await createSession(database.db, {
      userId: found.user.id,
      now: clock,
      ttlDays: 30,
    });
    let lineageId = 0;
    if (withLineage) {
      const [lineage] = await database.sql`
        insert into lineages (user_id, name, created_at)
        values (${found.user.id}, ${name}, '2026-11-01T00:00:00Z') returning id
      `;
      lineageId = Number(lineage!.id);
    }
    return { cookie: `${AUTH.sessionCookie}=${token}`, lineageId, userId: found.user.id };
  }

  async function alive(who: Player, bornYear = 1) {
    const [row] = await database.sql`
      insert into characters (lineage_id, world_id, region_id, born_year)
      values (${who.lineageId}, ${worldId}, ${homelandId}, ${bornYear}) returning id
    `;
    return Number(row!.id);
  }

  async function dead(who: Player, bornYear: number, diedYear: number, cause: string) {
    const [row] = await database.sql`
      insert into characters (lineage_id, world_id, region_id, born_year, died_year, cause_of_death)
      values (${who.lineageId}, ${worldId}, ${homelandId}, ${bornYear}, ${diedYear}, ${cause})
      returning id
    `;
    return Number(row!.id);
  }

  const enqueue = (who: Player, joinedAt: string) =>
    database.sql`
      insert into queue_entries (lineage_id, world_id, joined_at)
      values (${who.lineageId}, ${worldId}, ${joinedAt})
    `;

  /** Fills the world with anonymous living characters. */
  async function crowd(count: number) {
    await database.sql`
      with new_users as (
        insert into users (email)
        select 'crowd' || n || '@example.com' from generate_series(1, ${count}) as n returning id
      ), new_lineages as (
        insert into lineages (user_id, name)
        select id, 'Crowd ' || id from new_users returning id
      )
      insert into characters (lineage_id, world_id, region_id, born_year)
      select id, ${worldId}, ${homelandId}, 1 from new_lineages
    `;
  }

  const result = (year: number, resolvedAt: string, summary: object = {}) =>
    database.sql`
      insert into year_results (world_id, year, resolved_at, summary)
      values (${worldId}, ${year}, ${resolvedAt}, ${JSON.stringify(summary)}::jsonb)
    `;

  const get = (url: string, who?: Player) =>
    app.inject({ url, headers: who ? { cookie: who.cookie } : {} });

  beforeAll(async () => {
    database = await createTestDatabase(databaseUrl!, "api_world");
  });

  beforeEach(async () => {
    await database.truncateAll();
    clock = at("2026-12-09T15:00:00Z");
    const [world] = await database.sql`
      insert into worlds (number, seed, current_year, started_at)
      values (3, 42, ${YEAR}, '2026-11-30T00:00:00Z') returning id
    `;
    worldId = Number(world!.id);
    const [region] = await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered)
      values (${worldId}, 'Homeland', 'river_valley', 150, true) returning id
    `;
    homelandId = Number(region!.id);
    await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered)
      values (${worldId}, 'Unknown Lands', 'mountain', 100, false)
    `;
    await result(YEAR - 2, "2026-12-08T00:00:20Z", {
      population: { start: 10, births: 1, deaths: 0, end: 11 },
      deathsByCause: {},
      gold: { perCharacter: 1 },
    });
    await result(YEAR - 1, "2026-12-09T00:00:30Z", {
      population: { start: 11, births: 2, deaths: 3, end: 10 },
      deathsByCause: { famine: 2, sickness: 1 },
      gold: { perCharacter: 1 },
    });

    app = buildApp({
      commit: "test",
      checkDatabase: async () => true,
      rulesetVersion: async () => 1,
      auth: {
        db: database.db,
        appUrl: "https://play.example.com",
        mailer: null,
        google: null,
        now: () => clock,
      },
      world: {
        ruleset: async () => RULESET_DEFAULTS,
        yearDeadline: (started) =>
          yearDeadline(started, { appEnv: "production", yearIntervalMinutes: null }),
      },
    });
  });

  afterEach(async () => {
    await app.close();
  });

  afterAll(async () => {
    await database.destroy();
  });

  describe("GET /api/world/dashboard", () => {
    it("shows last year's attrition warning signs: a level and a cause, never a chance or date", async () => {
      await database.sql`delete from year_results where world_id = ${worldId}`;
      await result(YEAR - 1, "2026-12-09T00:00:30Z", {
        attrition: {
          risks: [
            {
              trigger: "food_shortage_or_surplus",
              level: "elevated",
              reason: "Food in store covers 40% of a year's eating, famine risk elevated",
            },
          ],
          fired: [],
          toll: 0,
          deaths: 0,
        },
      });
      const body = (await get("/api/world/dashboard")).json();
      expect(body.warnings).toEqual([
        {
          trigger: "food_shortage_or_surplus",
          level: "elevated",
          reason: "Food in store covers 40% of a year's eating, famine risk elevated",
        },
      ]);
      expect(JSON.stringify(body.warnings)).not.toMatch(/chance|roll/);
    });

    it("shows era, year, world number, living population and queue length to anyone", async () => {
      await crowd(40);
      const queued = await user("Waiting");
      await enqueue(queued, "2026-12-01T00:00:00Z");

      const response = await get("/api/world/dashboard");
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        server_now: clock.toISOString(),
        world: { number: 3, year: YEAR, era: 1 },
        deadline_at: "2026-12-10T00:00:00.000Z",
        resolving: false,
        population: { living: 40, cap: 1000 },
        queue: { length: 1 },
        food: { reserve: 0 },
        risks: { food_reserve_low: true },
        warnings: [],
        // One level for each of the five triggers, all quiet.
        risk_levels: [
          {
            trigger: "era_transition",
            name: "Era transition",
            level: "low",
            label: "Low",
            reason: null,
          },
          {
            trigger: "skill_out_of_band",
            name: "Skill outside its band",
            level: "low",
            label: "Low",
            reason: null,
          },
          {
            trigger: "food_shortage_or_surplus",
            name: "Food",
            level: "low",
            label: "Low",
            reason: null,
          },
          {
            trigger: "density",
            name: "Crowding and disease",
            level: "low",
            label: "Low",
            reason: null,
          },
          {
            trigger: "low_stability",
            name: "Low stability",
            level: "low",
            label: "Low",
            reason: null,
          },
        ],
        risk_scale: [
          { level: "low", label: "Low", from: 0 },
          { level: "elevated", label: "Raised", from: 0.25 },
          { level: "high", label: "High", from: 1 },
          { level: "severe", label: "Severe", from: 2 },
        ],
        years_since_cataclysm: null,
        windfalls: [],
        knowledge: 0,
        stability: { value: 100, max: 100 },
        // A world from before politics reads as the first structure, at its own position.
        politics: {
          structure: {
            id: "tribal_council",
            name: "Tribal council",
            since_year: YEAR,
            strengths: expect.any(Array),
            costs: expect.any(Array),
          },
          scales: [
            { id: "power", value: -0.6, low: "Dispersed", high: "Concentrated" },
            { id: "economy", value: 0.6, low: "Individual", high: "Collective" },
            { id: "rule", value: -0.6, low: "Free", high: "Ordered" },
          ],
          turnout: null,
          strain: { level: "none", reason: null },
          can_break: false,
          readings: [],
        },
        previous_world: null,
        // Only discovered regions.
        regions: [
          {
            id: homelandId,
            name: "Homeland",
            terrain: "river_valley",
            capacity: 150,
            population: 40,
          },
        ],
        last_year: {
          year: YEAR - 1,
          resolved_at: "2026-12-09T00:00:30.000Z",
          population_start: 11,
          births: 2,
          deaths: 3,
          population_end: 10,
          deaths_by_cause: { famine: 2, sickness: 1 },
          food: null,
          food_reserve_low: false,
          cataclysm: null,
          windfall: null,
          reasons: expect.any(Array),
        },
        history: [
          { year: YEAR - 2, population_end: 11, births: 1, deaths: 0 },
          { year: YEAR - 1, population_end: 10, births: 2, deaths: 3 },
        ],
      });
    });

    it("gives a signed-in player exactly what a spectator gets", async () => {
      const ash = await user("Ash");
      await alive(ash);
      const spectator = (await get("/api/world/dashboard")).json();
      const player = (await get("/api/world/dashboard", ash)).json();
      expect(player).toEqual(spectator);
    });

    it("contains totals only: nothing about any player or any action", async () => {
      const ash = await user("Ash");
      const characterId = await alive(ash);
      await database.sql`
        insert into actions (character_id, year, action_type) values (${characterId}, ${YEAR}, 'explore')
      `;
      const body = (await get("/api/world/dashboard")).body;
      for (const leak of ["explore", "action", "Ash", "ash@example.com", "lineage", "gold"]) {
        expect(body).not.toContain(leak);
      }
    });

    it("shows food in store, knowledge, stability, last year's food and any cataclysm", async () => {
      await database.sql`update worlds set knowledge = 7, stability = 42.5`;
      await database.sql`update regions set food_reserve = 12.25 where discovered`;
      await database.sql`update regions set food_reserve = 99 where not discovered`;
      await database.sql`
        update year_results set summary = summary || ${JSON.stringify({
          tally: {
            food: { produced: 30, consumed: 26, shortfall: 0, reserve: 12.25 },
            indicators: { foodReserveLow: true },
          },
          cataclysm: { type: "great_flood", name: "Great flood", tier: "major", toll: 0.2 },
        })}::jsonb
        where year = ${YEAR - 1}
      `;
      const body = (await get("/api/world/dashboard")).json();
      expect(body.food).toEqual({ reserve: 12.25 });
      expect(body.knowledge).toBe(7);
      expect(body.stability).toEqual({ value: 42.5, max: 100 });
      expect(body.last_year.food).toEqual({
        produced: 30,
        consumed: 26,
        shortfall: 0,
        reserve: 12.25,
      });
      expect(body.last_year.food_reserve_low).toBe(true);
      expect(body.last_year.cataclysm).toEqual({
        type: "great_flood",
        name: "Great flood",
        tier: "major",
      });
    });

    it("flags low food when the store would not feed the living for a year, and not otherwise", async () => {
      await crowd(10);
      const low = async () => (await get("/api/world/dashboard")).json().risks.food_reserve_low;
      await database.sql`update regions set food_reserve = 9.75 where discovered`;
      expect(await low()).toBe(true);
      // Exactly one year of food for ten people is not low.
      await database.sql`update regions set food_reserve = 10 where discovered`;
      expect(await low()).toBe(false);
    });

    it("reveals nothing about cataclysms to come: no chance, no lockout, no countdown", async () => {
      await database.sql`
        update worlds set last_cataclysm_year = ${YEAR - 3}, output_multiplier = 0.65,
                          output_penalty_until_year = ${YEAR + 1}
      `;
      const response = await get("/api/world/dashboard");
      expect(Object.keys(response.json()).sort()).toEqual([
        "deadline_at",
        "food",
        "history",
        "knowledge",
        "last_year",
        "politics",
        "population",
        "previous_world",
        "queue",
        "regions",
        "resolving",
        "risk_levels",
        "risk_scale",
        "risks",
        "server_now",
        "stability",
        "warnings",
        "windfalls",
        "world",
        "years_since_cataclysm",
      ]);
      // How long since the last one is shown, as information only.
      expect(response.json().years_since_cataclysm).toBe(3);
      // The risk panel is the five attrition triggers. None of them is a cataclysm.
      expect(response.json().risk_levels.map((risk: { trigger: string }) => risk.trigger)).toEqual([
        "era_transition",
        "skill_out_of_band",
        "food_shortage_or_surplus",
        "density",
        "low_stability",
      ]);
      expect(JSON.stringify(response.json().risk_levels)).not.toMatch(/cataclysm/i);
      expect(Object.keys(response.json().risks)).toEqual(["food_reserve_low"]);
      expect(Object.keys(response.json().world).sort()).toEqual(["era", "number", "year"]);
      for (const hidden of [
        "lockout",
        "chance",
        "last_cataclysm",
        "warned",
        "forecast",
        "countdown",
        "penalty",
        "0.008",
      ]) {
        expect(response.body.toLowerCase()).not.toContain(hidden);
      }
    });

    it("remembers the world before this one", async () => {
      await database.sql`
        insert into worlds (number, seed, status, current_year, ended_at, final_record)
        values (2, 5, 'ended', 61, now(), ${JSON.stringify({
          years_lasted: 61,
          furthest_era: 1,
          cause: "meteor_impact",
        })}::jsonb)
      `;
      expect((await get("/api/world/dashboard")).json().previous_world).toEqual({
        number: 2,
        years_lasted: 61,
        furthest_era: 1,
        cause: "meteor_impact",
      });
    });

    it("does not count the dead as living", async () => {
      const ash = await user("Ash");
      await dead(ash, 1, YEAR - 1, "famine");
      expect((await get("/api/world/dashboard")).json().population.living).toBe(0);
    });

    it("says the year is resolving after the deadline, and while a tick run is running", async () => {
      clock = at("2026-12-10T00:00:05Z");
      expect((await get("/api/world/dashboard")).json().resolving).toBe(true);
      clock = at("2026-12-09T15:00:00Z");
      await database.sql`insert into tick_runs (world_id, year) values (${worldId}, ${YEAR})`;
      expect((await get("/api/world/dashboard")).json().resolving).toBe(true);
    });

    it("has no last year before the first resolution, and answers 503 with no world", async () => {
      await database.sql`delete from year_results`;
      const fresh = (await get("/api/world/dashboard")).json();
      expect(fresh.last_year).toBeNull();
      expect(fresh.history).toEqual([]);
      // With no result, the year is counted from the world's start.
      expect(fresh.deadline_at).toBe("2026-12-01T00:00:00.000Z");

      await database.sql`update worlds set status = 'ended', ended_at = now()`;
      const response = await get("/api/world/dashboard");
      expect(response.statusCode).toBe(503);
      expect(response.json().code).toBe("NO_ACTIVE_WORLD");
    });
  });

  describe("GET /api/world/era", () => {
    /** Gives the first `count` of the crowd a skill, taken up in year 3. */
    const skilled = (count: number, skillId: string) => database.sql`
      update characters set skill_id = ${skillId}, skill_level = 1, skill_since_year = 3
      where id in (select id from characters where died_year is null order by id limit ${count})
    `;
    const era = async () => (await get("/api/world/era")).json();
    /** Replaces what the last resolved year published. */
    const lastYear = (summary: object) => database.sql`
      update year_results set summary = ${JSON.stringify(summary)}::jsonb where year = ${YEAR - 1}
    `;

    it("is public, and shows the three conditions for the next era", async () => {
      await crowd(100);
      await skilled(22, "farming");
      await database.sql`update worlds set knowledge = 2`;
      const response = await get("/api/world/era");
      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body).toMatchObject({
        year: YEAR,
        era: { number: 1, name: "Stone Age" },
        highest_era: 1,
        regressions: 0,
        transition: { state: "none" },
        // The Stone Age has no floor.
        upkeep: null,
      });
      expect(body.next).toEqual({
        number: 2,
        name: "Agricultural",
        held_before: false,
        knowledge: { have: 2, need: 4, percent: 50, met: false },
        gateway: { skill_id: "farming", skill: "Farming", share: 0.22, required: 0.3, met: false },
        years: { in_era: YEAR, minimum: 10, met: true },
      });
      expect(body.summary).toBe("Farming adoption at 22% of the 30% the next era needs");
    });

    it("reads 450 of 900 knowledge as 50%, and never more than 100%", async () => {
      await crowd(10);
      // Sized for many more people, so the target is far larger.
      await database.sql`update worlds set knowledge = 450, sized_for = 225000`;
      expect((await era()).next.knowledge).toEqual({
        have: 450,
        need: 900,
        percent: 50,
        met: false,
      });
      await database.sql`update worlds set knowledge = 5000`;
      expect((await era()).next.knowledge).toMatchObject({ percent: 100, met: true });
    });

    it("shows a transition in progress as a risk word, with the summary line", async () => {
      await crowd(100);
      await skilled(68, "farming");
      await database.sql`
        update worlds set era = 2, era_started_year = ${YEAR - 2}, highest_era_reached = 2,
          transition_start_year = ${YEAR - 2}, transition_era = 2, transition_sync_score = 0.8
      `;
      await lastYear({ attrition: { transitionNow: { level: "elevated", year: 2 } } });
      const body = await era();
      expect(body.transition).toEqual({
        state: "in_progress",
        at_risk: "Famine",
        risk: "elevated",
        gateway: { skill: "Farming", share: 0.68 },
      });
      expect(body.summary).toBe("Farming adoption at 68%, transition risk elevated");
      for (const level of ["low", "high", "severe"]) {
        await lastYear({ attrition: { transitionNow: { level } } });
        expect((await era()).transition.risk).toBe(level);
      }
    });

    it("never says when a transition's die-off will come: no date, countdown, chance or year of it", async () => {
      await crowd(100);
      await skilled(40, "farming");
      await database.sql`
        update worlds set era = 2, era_started_year = ${YEAR - 4}, highest_era_reached = 2,
          transition_start_year = ${YEAR - 4}, transition_era = 2, transition_sync_score = 1
      `;
      await lastYear({ attrition: { transitionNow: { level: "high", year: 4 } } });
      const response = await get("/api/world/era");
      expect(Object.keys(response.json().transition).sort()).toEqual([
        "at_risk",
        "gateway",
        "risk",
        "state",
      ]);
      for (const hidden of [
        "chance",
        "countdown",
        "sync",
        "start_year",
        "resolve",
        "luck",
        "toll",
      ]) {
        expect(response.body.toLowerCase(), hidden).not.toContain(hidden);
      }
      // The same answer however long the transition has lasted.
      await database.sql`update worlds set transition_start_year = ${YEAR - 8}`;
      expect((await get("/api/world/era")).json().transition).toEqual(response.json().transition);
    });

    it("shows what entering the next era would put at risk, as a word", async () => {
      await crowd(50);
      await lastYear({ eraProgress: { number: 1, prospect: "high" } });
      expect((await era()).prospect).toEqual({ at_risk: "Famine", risk: "high" });
      // An outlook worked out for another era is not shown.
      await database.sql`update worlds set era = 2, highest_era_reached = 2`;
      expect((await era()).prospect).toBeNull();
    });

    it("shows the margin above the upkeep floor, and the years spent below it", async () => {
      await crowd(140);
      await skilled(20, "farming");
      await database.sql`update worlds set era = 2, era_started_year = 2, highest_era_reached = 2`;
      // The Agricultural floor: 20 people, a tenth holding its skills.
      expect((await era()).upkeep).toEqual({
        status: "above",
        population: { have: 140, need: 20, margin: 120 },
        core_skills: { share: 20 / 140, required: 0.1, margin: 4 },
        years_below: 0,
        years_to_fall: 5,
        falls_to: "Stone Age",
      });
      await database.sql`update characters set skill_id = null, skill_level = 0`;
      await database.sql`update worlds set years_below_floor = 3, floor_status = 'below'`;
      expect((await era()).upkeep).toMatchObject({
        status: "below",
        core_skills: { share: 0, margin: -10 },
        years_below: 3,
        years_to_fall: 5,
      });
    });

    it("shows the collapse line: none in the Stone Age, a share of the recent peak after", async () => {
      await crowd(140);
      expect((await era()).collapse).toBeNull();
      await database.sql`update worlds set era = 2, era_started_year = 2, highest_era_reached = 2`;
      // 140 now, and 200 two years ago: the line is 45% of the most within memory.
      await database.sql`
        update year_results set summary = '{"population": {"end": 200}}'::jsonb where year = ${YEAR - 2}
      `;
      expect((await era()).collapse).toEqual({
        line: 90,
        living: 140,
        recent_peak: 200,
        margin: 50,
      });
    });

    it("says when an era was held before, and regains it after fewer years", async () => {
      await crowd(100);
      await database.sql`
        update worlds set era = 2, era_started_year = ${YEAR - 4}, highest_era_reached = 3,
          regression_count = 1
      `;
      const body = await era();
      expect(body).toMatchObject({ highest_era: 3, regressions: 1 });
      expect(body.next).toMatchObject({
        name: "Bronze Age",
        held_before: true,
        years: { in_era: 5, minimum: 5, met: true },
      });
    });

    it("holds nothing about any player: no action, dilemma answer, gold or character", async () => {
      const ash = await user("Ash");
      await alive(ash);
      await database.sql`update characters set gold = 777`;
      const signedOut = await get("/api/world/era");
      const signedIn = await get("/api/world/era", ash);
      expect(signedIn.json()).toEqual(signedOut.json());
      for (const hidden of ["gold", "777", "action", "dilemma", "character", "lineage", "ash"]) {
        expect(signedOut.body.toLowerCase(), hidden).not.toContain(hidden);
      }
      expect(Object.keys(signedOut.json()).sort()).toEqual([
        "collapse",
        "era",
        "highest_era",
        "next",
        "prospect",
        "regressions",
        "summary",
        "transition",
        "upkeep",
        "year",
      ]);
    });

    it("answers 503 when there is no world", async () => {
      await database.sql`update worlds set status = 'ended', ended_at = now()`;
      expect((await get("/api/world/era")).statusCode).toBe(503);
    });
  });

  describe("GET /api/me/queue", () => {
    it("shows position, queue length and the projected birth year against the current year", async () => {
      await crowd(100);
      const first = await user("First");
      const sixth = await user("Sixth");
      await enqueue(first, "2026-12-01T00:00:00Z");
      for (let index = 0; index < 4; index++) {
        await enqueue(await user(`Filler${index}`), `2026-12-02T00:00:0${index}Z`);
      }
      await enqueue(sixth, "2026-12-03T00:00:00Z");

      const front = (await get("/api/me/queue", first)).json();
      expect(front).toMatchObject({
        world: { number: 3, year: YEAR, era: 1 },
        deadline_at: "2026-12-10T00:00:00.000Z",
        resolving: false,
        lineage: { name: "First" },
        queue: {
          position: 1,
          length: 6,
          joined_at: "2026-12-01T00:00:00.000Z",
          // 100 living: five from the yearly rate and one from the queue boost
          // are born when this year resolves.
          projected_birth_year: YEAR,
          years_to_wait: 0,
          is_estimate: true,
        },
        population: { living: 100, cap: 1000 },
        last_life: null,
      });

      // Sixth in line: the queue boost lets the whole short line in this year.
      expect((await get("/api/me/queue", sixth)).json().queue).toMatchObject({
        position: 6,
        length: 6,
        projected_birth_year: YEAR,
        years_to_wait: 0,
      });
    });

    it("breaks a tie on joining time by who was entered first", async () => {
      const a = await user("TieA");
      const b = await user("TieB");
      await enqueue(a, "2026-12-01T00:00:00Z");
      await enqueue(b, "2026-12-01T00:00:00Z");
      expect((await get("/api/me/queue", a)).json().queue.position).toBe(1);
      expect((await get("/api/me/queue", b)).json().queue.position).toBe(2);
    });

    it("gives a founding-band estimate in an empty world, and none when the world is full", async () => {
      const ash = await user("Ash");
      await enqueue(ash, "2026-12-01T00:00:00Z");
      expect((await get("/api/me/queue", ash)).json().queue).toMatchObject({
        position: 1,
        projected_birth_year: YEAR,
      });

      await crowd(1000);
      expect((await get("/api/me/queue", ash)).json().queue).toMatchObject({
        projected_birth_year: null,
        years_to_wait: null,
      });
    });

    it("shows a dead player their last life", async () => {
      const ash = await user("Ash");
      await dead(ash, 2, 4, "sickness");
      await dead(ash, 6, YEAR - 1, "famine");
      await enqueue(ash, "2026-12-09T00:00:30Z");
      expect((await get("/api/me/queue", ash)).json().last_life).toEqual({
        born_year: 6,
        died_year: YEAR - 1,
        cause_of_death: "famine",
        years_lived: 3,
      });
    });

    it("tells a living player, an unnamed one and an unqueued one apart with 404", async () => {
      const living = await user("Living");
      await alive(living);
      const unnamed = await user("Unnamed", false);
      const stray = await user("Stray");

      const cases: [Player, string][] = [
        [living, "living"],
        [unnamed, "no_lineage"],
        [stray, "not_queued"],
      ];
      for (const [who, state] of cases) {
        const response = await get("/api/me/queue", who);
        expect(response.statusCode).toBe(404);
        expect(response.json()).toMatchObject({ code: "NOT_IN_QUEUE", state });
      }
    });

    it("returns 401 when signed out, and says nothing about anyone else in line", async () => {
      expect((await get("/api/me/queue")).statusCode).toBe(401);
      const ash = await user("Ash");
      const birch = await user("Birch");
      await enqueue(birch, "2026-12-01T00:00:00Z");
      await enqueue(ash, "2026-12-02T00:00:00Z");
      const body = (await get("/api/me/queue", ash)).body;
      expect(body).not.toContain("Birch");
      expect(body).not.toContain("birch@example.com");
    });
  });

  describe("GET /api/me/review", () => {
    it("shows a survivor their own action, the gold they earned and the world's totals", async () => {
      const ash = await user("Ash");
      const characterId = await alive(ash, 3);
      await database.sql`
        insert into actions (character_id, year, action_type) values (${characterId}, ${YEAR - 1}, 'explore')
      `;
      // Their ledger for the year: the year survived, and a discovery.
      await database.sql`
        insert into gold_entries (character_id, year, amount, reason)
        values (${characterId}, ${YEAR - 1}, 1, 'daily'), (${characterId}, ${YEAR - 1}, 10, 'discovery')
      `;

      const response = await get("/api/me/review", ash);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        year: YEAR - 1,
        world: { number: 3, current_year: YEAR },
        you: {
          outcome: "lived",
          action: { action_type: "explore", label: "Explore" },
          submitted: true,
          missed_turn: false,
          gold_earned: 11,
          gold: [
            { reason: "daily", amount: 1 },
            { reason: "discovery", amount: 10 },
          ],
          goals: [],
          cause_of_death: null,
          age: 6,
        },
        world_year: {
          year: YEAR - 1,
          resolved_at: "2026-12-09T00:00:30.000Z",
          population_start: 11,
          births: 2,
          deaths: 3,
          population_end: 10,
          deaths_by_cause: { famine: 2, sickness: 1 },
          food: null,
          food_reserve_low: false,
          cataclysm: null,
          windfall: null,
          reasons: expect.any(Array),
        },
        situation: { kind: "quiet", title: null, body: null, effects: [], dilemma: null },
        die_off: null,
        previous_year: YEAR - 2,
        next_year: null,
      });
    });

    it("shows a missed turn as the default action, played for them", async () => {
      const ash = await user("Ash");
      await alive(ash, 3);
      expect((await get("/api/me/review", ash)).json().you).toMatchObject({
        outcome: "lived",
        action: { action_type: "work", label: "Work" },
        submitted: false,
        missed_turn: true,
        gold_earned: 0,
      });
    });

    it("shows no gold for a year spent resting", async () => {
      const ash = await user("Ash");
      const characterId = await alive(ash, 3);
      await database.sql`
        insert into actions (character_id, year, action_type) values (${characterId}, ${YEAR - 1}, 'rest')
      `;
      expect((await get("/api/me/review", ash)).json().you).toMatchObject({
        outcome: "lived",
        action: { action_type: "rest", label: "Rest" },
        gold_earned: 0,
      });
    });

    it("shows a death with its cause and no gold", async () => {
      const ash = await user("Ash");
      await dead(ash, 3, YEAR - 1, "famine");
      expect((await get("/api/me/review", ash)).json().you).toMatchObject({
        outcome: "died",
        cause_of_death: "famine",
        gold_earned: 0,
      });
    });

    it("tells apart being born that year, waiting in the queue, and not having joined", async () => {
      const newborn = await user("Newborn");
      await alive(newborn, YEAR - 1);
      const waiting = await user("Waiting");
      await enqueue(waiting, "2026-12-01T00:00:00Z");
      const late = await user("Late");
      await database.sql`
        update lineages set created_at = '2026-12-09T12:00:00Z' where id = ${late.lineageId}
      `;
      const unnamed = await user("Unnamed", false);

      expect((await get("/api/me/review", newborn)).json().you).toEqual({ outcome: "born" });
      expect((await get("/api/me/review", waiting)).json().you).toEqual({ outcome: "waiting" });
      expect((await get("/api/me/review", late)).json().you).toEqual({ outcome: "not_playing" });
      expect((await get("/api/me/review", unnamed)).json().you).toEqual({ outcome: "not_playing" });
    });

    it("reviews an earlier year, with links to the years either side", async () => {
      const ash = await user("Ash");
      await dead(ash, 3, YEAR - 1, "famine");
      const earlier = (await get(`/api/me/review?year=${YEAR - 2}`, ash)).json();
      expect(earlier).toMatchObject({
        year: YEAR - 2,
        you: { outcome: "lived" },
        previous_year: null,
        next_year: YEAR - 1,
      });
    });

    it("never shows one player another's action", async () => {
      const ash = await user("Ash");
      const birch = await user("Birch");
      const ashCharacter = await alive(ash, 3);
      await alive(birch, 3);
      await database.sql`
        insert into actions (character_id, year, action_type) values (${ashCharacter}, ${YEAR - 1}, 'explore')
      `;
      const response = await get("/api/me/review", birch);
      expect(response.json().you.action).toEqual({ action_type: "work", label: "Work" });
      expect(response.body).not.toContain("explore");
      expect(response.body).not.toContain("Ash");
    });

    it("answers 404 for a year that has not been resolved, 400 for nonsense, 401 signed out", async () => {
      const ash = await user("Ash");
      for (const year of [YEAR, YEAR + 5]) {
        const response = await get(`/api/me/review?year=${year}`, ash);
        expect(response.statusCode).toBe(404);
        expect(response.json()).toMatchObject({ code: "YEAR_NOT_RESOLVED", last_year: YEAR - 1 });
      }
      expect((await get("/api/me/review?year=soon", ash)).statusCode).toBe(400);
      expect((await get("/api/me/review?year=0", ash)).statusCode).toBe(400);
      expect((await get("/api/me/review")).statusCode).toBe(401);

      await database.sql`delete from year_results`;
      const none = await get("/api/me/review", ash);
      expect(none.statusCode).toBe(404);
      expect(none.json().last_year).toBeNull();
    });
  });

  describe("GET /health/tick", () => {
    it("is ok before the deadline and for a short grace after it", async () => {
      for (const time of ["2026-12-09T15:00:00Z", "2026-12-10T00:00:00Z", "2026-12-10T00:14:00Z"]) {
        clock = at(time);
        const response = await get("/health/tick");
        expect(response.statusCode).toBe(200);
        expect(response.json()).toMatchObject({
          status: "ok",
          world: { number: 3, year: YEAR },
          deadline_at: "2026-12-10T00:00:00.000Z",
          last_resolved: { year: YEAR - 1 },
        });
      }
    });

    it("answers 503 when the year is overdue, with how late it is", async () => {
      clock = at("2026-12-10T06:00:00Z");
      const response = await get("/health/tick");
      expect(response.statusCode).toBe(503);
      expect(response.json()).toMatchObject({ status: "overdue", minutes_late: 360 });
    });

    it("answers 503 when the last attempt at the year failed, without saying why", async () => {
      await database.sql`
        insert into tick_runs (world_id, year, status, finished_at, error)
        values (${worldId}, ${YEAR}, 'failed', now(), 'secret detail')
      `;
      const response = await get("/health/tick");
      expect(response.statusCode).toBe(503);
      expect(response.json().status).toBe("failed");
      expect(response.body).not.toContain("secret detail");
    });

    it("answers 503 when there is no active world", async () => {
      await database.sql`update worlds set status = 'ended', ended_at = now()`;
      expect((await get("/health/tick")).statusCode).toBe(503);
    });
  });

  describe("spectator access", () => {
    it("lets a signed-out visitor read every public route and none of the private ones", async () => {
      for (const url of [
        "/api/world/dashboard",
        "/api/world/era",
        "/health",
        "/health/tick",
        "/api/auth/providers",
      ]) {
        expect((await get(url)).statusCode, url).toBe(200);
      }
      for (const url of ["/api/me", "/api/me/turn", "/api/me/queue", "/api/me/review"]) {
        const response = await get(url);
        expect(response.statusCode, url).toBe(401);
        expect(response.json().code).toBe("NOT_SIGNED_IN");
      }
      const writes: ["POST" | "PUT", string][] = [
        ["PUT", "/api/me/action"],
        ["PUT", "/api/me/briefing-seen"],
        ["POST", "/api/lineage"],
      ];
      for (const [method, url] of writes) {
        expect((await app.inject({ method, url, payload: {} })).statusCode, url).toBe(401);
      }
    });
  });
});
