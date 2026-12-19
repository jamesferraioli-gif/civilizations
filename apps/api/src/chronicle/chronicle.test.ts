import { AUTH, yearDeadline } from "@civ/config";
import { createSession, findOrCreateUser, seedCatalogues } from "@civ/db";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import { RULESET_DEFAULTS } from "@civ/rules";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../app";

// Runs against a private database on a local Postgres: CI's service or Docker Compose.
const databaseUrl = process.env.DATABASE_URL;
const YEAR = 10;

describe.skipIf(!isLocalDatabase(databaseUrl))("the chronicle and the hall over the API", () => {
  let database: TestDatabase;
  let app: FastifyInstance;
  let worldId: number;
  let homelandId: number;
  const clock = new Date("2026-12-09T15:00:00Z");

  interface Player {
    cookie: string;
    characterId: number;
    lineageId: number;
  }

  async function player(
    name: string,
    options: { gold?: number; living?: boolean; skillId?: string } = {},
  ): Promise<Player> {
    const found = await findOrCreateUser(database.db, { email: `${name}@example.com` });
    if (found.status !== "ok") throw new Error("could not create user");
    const token = await createSession(database.db, {
      userId: found.user.id,
      now: clock,
      ttlDays: 30,
    });
    const [lineage] = await database.sql`
      insert into lineages (user_id, name, created_at)
      values (${found.user.id}, ${name}, '2026-11-01T00:00:00Z') returning id
    `;
    const gold = options.gold ?? 0;
    const [character] = await database.sql`
      insert into characters (lineage_id, world_id, region_id, born_year, gold, skill_id, skill_level,
        died_year, cause_of_death)
      values (${lineage!.id}, ${worldId}, ${homelandId}, 1, ${options.living === false ? 0 : gold},
        ${options.skillId ?? null}, ${options.skillId ? 1 : 0},
        ${options.living === false ? YEAR - 1 : null}, ${options.living === false ? "sickness" : null})
      returning id
    `;
    // The ledger always adds up to the balance.
    if (gold > 0 && options.living !== false) {
      await database.sql`
        insert into gold_entries (character_id, year, amount, reason)
        values (${character!.id}, ${YEAR - 1}, ${gold}, 'daily')
      `;
    }
    return {
      cookie: `${AUTH.sessionCookie}=${token}`,
      characterId: Number(character!.id),
      lineageId: Number(lineage!.id),
    };
  }

  beforeAll(async () => {
    database = await createTestDatabase(databaseUrl!, "api_chronicle");
  });
  afterAll(async () => {
    await database.destroy();
  });
  beforeEach(async () => {
    await database.truncateAll();
    await seedCatalogues(database.db);
    const [world] = await database.sql`
      insert into worlds (number, seed, current_year, era, started_at)
      values (3, 42, ${YEAR}, 3, '2026-11-30T00:00:00Z') returning id
    `;
    worldId = Number(world!.id);
    const [region] = await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered)
      values (${worldId}, 'Homeland', 'river_valley', 150, true) returning id
    `;
    homelandId = Number(region!.id);
    await database.sql`
      insert into year_results (world_id, year, resolved_at, summary)
      values (${worldId}, ${YEAR - 1}, '2026-12-09T00:00:30Z', '{}'::jsonb)
    `;
    const deadline = (started: Date) =>
      yearDeadline(started, { appEnv: "production", yearIntervalMinutes: null });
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
      world: { ruleset: async () => RULESET_DEFAULTS, yearDeadline: deadline },
      turn: {
        rules: async () => ({ childhoodYears: 3, missedTurnMultiplier: 2 }),
        yearDeadline: deadline,
      },
    });
  });
  afterEach(async () => {
    await app.close();
  });

  async function entry(
    year: number,
    kind: string,
    ref: string,
    data: object = {},
    lineageIds: number[] = [],
    text = `Year ${year}: something happened.`,
  ) {
    const [row] = await database.sql`
      insert into chronicle_entries (world_id, year, kind, event_ref, text, lineage_ids, data)
      values (${worldId}, ${year}, ${kind}, ${ref}, ${text}, ${lineageIds}, ${JSON.stringify(data)}::jsonb)
      returning id
    `;
    return Number(row!.id);
  }
  const chronicle = (query = "") => app.inject({ url: `/api/chronicle${query}` });

  describe("GET /api/chronicle", () => {
    it("is open to a signed-out visitor, for the world being lived", async () => {
      await entry(4, "era_change", "era", {
        fromEra: 1,
        fromName: "Stone Age",
        toEra: 2,
        toName: "Agricultural",
      });
      const response = await chronicle();
      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.world).toEqual({ id: worldId, number: 3, year: YEAR });
      expect(body.entries).toEqual([
        {
          id: expect.any(Number),
          year: 4,
          kind: "era_change",
          text: "Year 4: something happened.",
          lineages: [],
          data: { fromEra: 1, fromName: "Stone Age", toEra: 2, toName: "Agricultural" },
          monument_id: null,
        },
      ]);
      expect(body.next_cursor).toBeNull();
      expect(body.notable_lives).toEqual([]);
    });

    it("returns only the years asked for, in year order, fifty to a page with a cursor to the next", async () => {
      for (let year = 95; year <= 125; year++) {
        for (const ref of ["a", "b", "c"]) await entry(year, "discovery", `${ref}${year}`);
      }
      const first = (await chronicle("?from=100&to=120")).json();
      expect(first.entries).toHaveLength(50);
      const years = first.entries.map((row: { year: number }) => row.year);
      expect(Math.min(...years)).toBe(100);
      expect([...years].sort((a: number, b: number) => a - b)).toEqual(years);
      expect(first.next_cursor).toMatch(/^\d+:\d+$/);
      const second = (await chronicle(`?from=100&to=120&cursor=${first.next_cursor}`)).json();
      expect(second.entries).toHaveLength(13);
      expect(second.next_cursor).toBeNull();
      expect(second.notable_lives).toBeUndefined();
      const all = [...first.entries, ...second.entries];
      expect(new Set(all.map((row: { id: number }) => row.id)).size).toBe(63);
      expect(all.every((row: { year: number }) => row.year >= 100 && row.year <= 120)).toBe(true);
      // Newest first, when asked.
      const newest = (await chronicle("?from=100&to=120&order=newest&limit=5")).json();
      expect(newest.entries.map((row: { year: number }) => row.year)).toEqual([
        120, 120, 120, 119, 119,
      ]);
      const after = (
        await chronicle(`?from=100&to=120&order=newest&limit=5&cursor=${newest.next_cursor}`)
      ).json();
      expect(after.entries.map((row: { year: number }) => row.year)).toEqual([
        119, 118, 118, 118, 117,
      ]);
    });

    it("filters by kind, and can leave out single deaths and discoveries", async () => {
      await entry(5, "regression", "era", {
        fromEra: 3,
        fromName: "Bronze Age",
        toEra: 2,
        toName: "Agricultural",
      });
      await entry(5, "death", "c1", {
        lineageName: "Ash",
        cause: "sickness",
        regionId: 1,
        age: 30,
      });
      await entry(6, "discovery", "c2", { lineageName: "Ash", found: "knowledge" });
      await entry(6, "die_off", "attrition", {
        factors: [],
        expectedToll: 0.1,
        luck: 1,
        finalToll: 0.1,
        living: 10,
        deaths: 1,
      });
      const kinds = async (query: string) =>
        (await chronicle(query)).json().entries.map((row: { kind: string }) => row.kind);
      expect(await kinds("?kind=regression")).toEqual(["regression"]);
      expect(await kinds("?highlights=1")).toEqual(["regression", "die_off"]);
      expect(await kinds("")).toEqual(["regression", "death", "discovery", "die_off"]);
      expect((await chronicle("?kind=nonsense")).statusCode).toBe(400);
      expect((await chronicle("?cursor=abc")).statusCode).toBe(400);
      expect((await chronicle("?world_id=999")).statusCode).toBe(404);
    });

    it("sends a die-off's calculation: the trigger, the final toll, and each factor with its weight", async () => {
      await entry(7, "die_off", "attrition", {
        factors: [
          { trigger: "density", imbalance: 1.4, expectedToll: 0.12 },
          { trigger: "low_stability", imbalance: 0.6, expectedToll: 0.05 },
        ],
        expectedToll: 0.17,
        luck: 1.1,
        finalToll: 0.187,
        living: 400,
        deaths: 75,
        selections: [{ characterId: 1, risk: 0.5, roll: 0.2, died: true }],
      });
      const [row] = (await chronicle()).json().entries;
      expect(row.data).toEqual({
        factors: [
          { trigger: "density", imbalance: 1.4, expectedToll: 0.12 },
          { trigger: "low_stability", imbalance: 0.6, expectedToll: 0.05 },
        ],
        expectedToll: 0.17,
        luck: 1.1,
        finalToll: 0.187,
        living: 400,
        deaths: 75,
      });
    });

    it("sends a project's builders largest first, and says which lineages can still be linked to", async () => {
      const ash = await player("ash");
      const gone = await player("gone");
      await database.sql`update lineages set retired_at = now(), name = 'Departed #' || id where id = ${gone.lineageId}`;
      await entry(
        8,
        "project_credit",
        "p1",
        {
          projectId: 1,
          type: "granary",
          name: "Granary",
          regionId: homelandId,
          builders: [
            { lineageId: gone.lineageId, name: "gone", contribution: 12, rank: 1, gold: 9 },
            { lineageId: ash.lineageId, name: "ash", contribution: 4, rank: 2 },
          ],
        },
        [gone.lineageId, ash.lineageId],
      );
      const [row] = (await chronicle()).json().entries;
      expect(row.data.builders).toEqual([
        { lineageId: gone.lineageId, name: "gone", contribution: 12, rank: 1, linkable: false },
        { lineageId: ash.lineageId, name: "ash", contribution: 4, rank: 2, linkable: true },
      ]);
      expect(row.lineages).toEqual([
        { id: gone.lineageId, linkable: false },
        { id: ash.lineageId, linkable: true },
      ]);
    });

    it("never sends an action, a dilemma answer, gold or an amount, even if one were stored", async () => {
      const ash = await player("ash", { gold: 777 });
      await entry(
        9,
        "death",
        "c9",
        {
          lineageName: "ash",
          cause: "sickness",
          regionId: homelandId,
          age: 40,
          action_type: "explore",
          dilemma_answer: "a",
          gold: 777,
          amount: 5,
        },
        [ash.lineageId],
        "Year 9: ash died of sickness, aged 40.",
      );
      const text = JSON.stringify((await chronicle()).json());
      expect(text).toContain("ash died of sickness");
      expect(text).not.toMatch(/action_type|dilemma_answer|gold|amount|777|explore/);
    });

    it("marks an entry that left a monument, and lists the notable lives as they stand", async () => {
      const ash = await player("ash");
      const id = await entry(9, "cataclysm", "plague", {
        type: "plague",
        name: "Plague",
        tier: "major",
        regionIds: [homelandId],
        toll: 0.3,
        living: 100,
        deaths: 31,
        effectYears: 2,
      });
      const [stone] = await database.sql`
        insert into monuments (world_id, year, event_ref, region_id, toll_pct, lineage_ids)
        values (${worldId}, 9, 'plague', ${homelandId}, 0.31, ${[ash.lineageId]}) returning id
      `;
      await entry(
        3,
        "notable_life",
        "oldest_living",
        { record: "oldest_living", lineageName: "old", years: 20 },
        [999],
      );
      await entry(
        9,
        "notable_life",
        "oldest_living",
        { record: "oldest_living", lineageName: "ash", years: 31 },
        [ash.lineageId],
      );
      const body = (await chronicle("?kind=cataclysm")).json();
      expect(body.entries[0]).toMatchObject({ id, monument_id: Number(stone!.id) });
      expect(body.notable_lives).toEqual([
        {
          record: "oldest_living",
          lineage_id: ash.lineageId,
          name: "ash",
          years: 31,
          since_year: 9,
        },
      ]);
    });
  });

  describe("GET /api/hall and GET /api/worlds", () => {
    async function ended(
      number: number,
      values: {
        era: number;
        years: number;
        cause?: string;
        settled?: number;
        alive?: number;
        thousand?: boolean;
      },
    ) {
      const [world] = await database.sql`
        insert into worlds (number, seed, current_year, era, status, ended_at, started_at)
        values (${number}, ${number}, ${values.years}, 1, 'ended', '2026-11-01T00:00:00Z', '2026-10-01T00:00:00Z')
        returning id
      `;
      await database.sql`
        insert into world_archives (world_id, furthest_era, years_lasted, cause, planets_settled, planets_alive, thousand_year)
        values (${world!.id}, ${values.era}, ${values.years}, ${values.cause ?? "plague"},
          ${values.settled ?? 0}, ${values.alive ?? 0}, ${values.thousand ?? false})
      `;
      return Number(world!.id);
    }

    it("lists ended worlds only, newest first, with what each reached and what finished it", async () => {
      await ended(1, { era: 4, years: 212, cause: "great_flood" });
      await ended(2, { era: 9, years: 1000, settled: 3, alive: 1 });
      const response = await app.inject({ url: "/api/hall" });
      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.ended.map((world: { number: number }) => world.number)).toEqual([2, 1]);
      expect(body.ended[0]).toMatchObject({
        number: 2,
        furthest_era: 9,
        furthest_era_name: "Modern",
        years_lasted: 1000,
        planets_settled: 3,
        planets_alive: 1,
        thousand_year: false,
      });
      expect(body.ended[1]).toMatchObject({ cause: "great_flood", furthest_era_name: "Iron Age" });
      // The world being lived is not in the hall.
      expect(body.ended.some((world: { number: number }) => world.number === 3)).toBe(false);
      expect(body.records.longest_world).toEqual({ number: 2, years: 1000 });
      expect(body.records.furthest_era).toEqual({ number: 2, era: 9, era_name: "Modern" });
    });

    it("keeps the longest-lived lineage across all worlds, from each lineage's own record, and never a bot", async () => {
      const ash = await player("ash");
      const birch = await player("birch");
      const bot = await player("bot");
      await database.sql`update lineages set longest_life = 61 where id = ${ash.lineageId}`;
      await database.sql`update lineages set longest_life = 88 where id = ${birch.lineageId}`;
      await database.sql`update lineages set longest_life = 300, is_bot = true where id = ${bot.lineageId}`;
      const { records } = (await app.inject({ url: "/api/hall" })).json();
      expect(records.longest_lived_lineage).toEqual({
        lineage_id: birch.lineageId,
        name: "birch",
        years: 88,
        linkable: true,
      });
    });

    it("says so when no world has ended and nobody has lived", async () => {
      const body = (await app.inject({ url: "/api/hall" })).json();
      expect(body).toEqual({
        ended: [],
        records: { longest_lived_lineage: null, longest_world: null, furthest_era: null },
      });
    });

    it("gives the same hall through GET /api/worlds, with no action, gold or player in either", async () => {
      await ended(1, { era: 4, years: 212 });
      const ash = await player("ash", { gold: 777 });
      await database.sql`update lineages set longest_life = 61 where id = ${ash.lineageId}`;
      const worlds = (await app.inject({ url: "/api/worlds" })).json();
      const hall = (await app.inject({ url: "/api/hall" })).json();
      expect(worlds.ended).toEqual(hall.ended);
      expect(worlds.records).toEqual(hall.records);
      expect(worlds.worlds.map((world: { number: number }) => world.number).sort()).toEqual([1, 3]);
      const text = JSON.stringify([worlds, hall]);
      expect(text).not.toMatch(/action|gold|777|email|character/i);
    });
  });
});
