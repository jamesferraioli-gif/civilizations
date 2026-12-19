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

describe.skipIf(!isLocalDatabase(databaseUrl))("the map over the API", () => {
  let database: TestDatabase;
  let app: FastifyInstance;
  let worldId: number;
  let homelandId: number;
  let granaryId: number;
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
    database = await createTestDatabase(databaseUrl!, "api_regions");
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
    const [granary] = await database.sql`
      insert into projects (world_id, region_id, type, era_available, labour_required)
      values (${worldId}, ${homelandId}, 'granary', 2, 40) returning id
    `;
    granaryId = Number(granary!.id);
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

  async function addRegion(
    name: string,
    options: {
      discovered?: boolean;
      x?: number;
      y?: number;
      link?: boolean;
      terrain?: string;
    } = {},
  ) {
    const [row] = await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered, map_x, map_y, discovered_year)
      values (${worldId}, ${name}, ${options.terrain ?? "coast"}, 100, ${options.discovered ?? true},
        ${options.x ?? 1}, ${options.y ?? 0}, ${YEAR - 3})
      returning id
    `;
    const id = Number(row!.id);
    if (options.link !== false) {
      await database.sql`insert into region_links (region_a_id, region_b_id) values (${homelandId}, ${id})`;
    }
    return id;
  }
  const regions = async (who?: Player) =>
    (
      await app.inject({ url: "/api/world/regions", headers: who ? { cookie: who.cookie } : {} })
    ).json();
  const migrate = (who: Player | null, payload: object) =>
    app.inject({
      method: "POST",
      url: "/api/me/migrate",
      headers: who ? { cookie: who.cookie } : {},
      payload,
    });
  const actionOf = async (who: Player) =>
    (
      await database.sql`
        select action_type, target_region_id from actions where character_id = ${who.characterId}
      `
    )[0] ?? null;

  describe("GET /api/world/regions", () => {
    it("shows anyone the discovered regions, with no sign-in", async () => {
      const coast = await addRegion("Far Shore");
      await player("ash");
      await player("birch");
      const response = await app.inject({ url: "/api/world/regions" });
      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.world).toEqual({ number: 3, year: YEAR, era: 3 });
      expect(body.regions.map((region: { id: number }) => region.id)).toEqual([homelandId, coast]);
      expect(body.regions[0]).toMatchObject({
        name: "Homeland",
        terrain: "river_valley",
        terrain_name: "River valley",
        population: 2,
        crowded: false,
        map_x: 0,
        map_y: 0,
        adjacent_region_ids: [coast],
        projects: [{ id: granaryId, name: "Granary", state: "building", progress_percent: 0 }],
        recent_disasters: [],
      });
      expect(body.regions[0].capacity).toBeGreaterThan(0);
      expect(body.regions[1]).toMatchObject({
        name: "Far Shore",
        terrain_name: "Coast",
        population: 0,
        density_percent: 0,
        adjacent_region_ids: [homelandId],
        projects: [],
      });
    });

    it("says nothing of a region nobody has found: only how many places are unexplored", async () => {
      await addRegion("Far Shore");
      await addRegion("Hidden Vale", { discovered: false, x: 0, y: 1, terrain: "steppe" });
      const body = await regions();
      expect(body.regions).toHaveLength(2);
      expect(body.hidden_count).toBe(RULESET_DEFAULTS.regions.max - 2);
      const text = JSON.stringify(body);
      expect(text).not.toContain("Hidden Vale");
      expect(text).not.toContain("steppe");
      // Nor is it anyone's neighbour.
      for (const region of body.regions) expect(region.adjacent_region_ids).not.toContain(4);
    });

    it("counts only the living, and flags a region at or over its limit as crowded", async () => {
      await player("ash");
      await player("gone", { living: false });
      const [home] = (await regions()).regions;
      expect(home.population).toBe(1);
      // Fill the homeland to its limit.
      const limit = Math.ceil(home.capacity * RULESET_DEFAULTS.attrition.densityLimit);
      await database.sql`
        with new_users as (
          insert into users (email)
          select 'crowd' || n || '@example.com' from generate_series(1, ${limit}) as n returning id
        ), new_lineages as (
          insert into lineages (user_id, name) select id, 'Crowd ' || id from new_users returning id
        )
        insert into characters (lineage_id, world_id, region_id, born_year)
        select id, ${worldId}, ${homelandId}, 1 from new_lineages
      `;
      const [full] = (await regions()).regions;
      expect(full.density_percent).toBeGreaterThanOrEqual(100);
      expect(full.crowded).toBe(true);
    });

    it("shows a cataclysm of the last ten years where it struck, and none elsewhere or longer ago", async () => {
      const coast = await addRegion("Far Shore");
      await database.sql`
        insert into cataclysms (world_id, year, tier, type, toll_pct, region_ids, effect_years) values
          (${worldId}, ${YEAR - 2}, 'major', 'great_flood', 0.18, ${[homelandId]}, 3),
          (${worldId}, ${YEAR - 1}, 'minor', 'plague', 0.05, ${[coast]}, 1)
      `;
      const body = await regions();
      expect(body.regions[0].recent_disasters).toEqual([
        {
          type: "great_flood",
          name: "Great flood",
          year: YEAR - 2,
          tier: "major",
          toll_percent: 18,
        },
      ]);
      expect(body.regions[1].recent_disasters.map((event: { type: string }) => event.type)).toEqual(
        ["plague"],
      );
      await database.sql`update cataclysms set year = 1`;
      await database.sql`update worlds set current_year = 40`;
      expect((await regions()).regions[0].recent_disasters).toEqual([]);
    });

    it("holds no action, gold or character of anyone", async () => {
      const ash = await player("ash", { gold: 777 });
      await database.sql`
        insert into actions (character_id, year, action_type) values (${ash.characterId}, ${YEAR}, 'explore')
      `;
      const text = JSON.stringify(await regions(ash));
      expect(text).not.toContain("777");
      expect(text).not.toMatch(/action|gold|character|lineage|email/i);
    });
  });

  describe("POST /api/me/migrate", () => {
    it("stores Migrate to a bordering region as the day's action, and a second call replaces the first", async () => {
      const coast = await addRegion("Far Shore");
      const hills = await addRegion("High Pass", { x: 0, y: 1, terrain: "mountain" });
      const ash = await player("ash");
      const first = await migrate(ash, { region_id: coast });
      expect(first.statusCode).toBe(200);
      expect(first.json().action).toMatchObject({
        action_type: "migrate",
        target_region_id: coast,
      });
      expect(await actionOf(ash)).toMatchObject({
        action_type: "migrate",
        target_region_id: String(coast),
      });
      expect((await migrate(ash, { region_id: hills })).statusCode).toBe(200);
      expect(await actionOf(ash)).toMatchObject({ target_region_id: String(hills) });
      // Nobody has moved: the map still counts them at home.
      expect((await regions()).regions[0].population).toBe(1);
      // Choosing Work after all replaces it.
      await app.inject({
        method: "PUT",
        url: "/api/me/action",
        headers: { cookie: ash.cookie },
        payload: { action_type: "work" },
      });
      expect(await actionOf(ash)).toMatchObject({ action_type: "work", target_region_id: null });
    });

    it("refuses a region that does not border the character's own, is undiscovered, or is their own", async () => {
      const far = await addRegion("Beyond", { link: false, x: 2, y: 0 });
      const hidden = await addRegion("Hidden Vale", { discovered: false, x: 0, y: 1 });
      const ash = await player("ash");
      for (const target of [far, hidden, homelandId, 99999]) {
        const response = await migrate(ash, { region_id: target });
        expect(response.statusCode, String(target)).toBe(400);
        expect(response.json().message, String(target)).toBeTruthy();
      }
      for (const body of [{}, { region_id: "north" }, { region_id: far, extra: 1 }]) {
        expect((await migrate(ash, body)).statusCode).toBe(400);
      }
      expect(await actionOf(ash)).toBeNull();
    });

    it("turns away the signed-out with 401, and the dead or waiting with 409", async () => {
      const coast = await addRegion("Far Shore");
      expect((await migrate(null, { region_id: coast })).statusCode).toBe(401);
      const gone = await player("gone", { living: false });
      expect((await migrate(gone, { region_id: coast })).statusCode).toBe(409);
    });

    it("offers only bordering regions as places to go", async () => {
      const coast = await addRegion("Far Shore");
      await addRegion("Beyond", { link: false, x: 2, y: 0 });
      const ash = await player("ash");
      const turn = (
        await app.inject({ url: "/api/me/turn", headers: { cookie: ash.cookie } })
      ).json();
      expect(turn.migrate_targets).toEqual([{ id: coast, name: "Far Shore" }]);
    });

    it("allows a move into a region that is already full", async () => {
      const coast = await addRegion("Far Shore");
      await database.sql`update regions set capacity = 1 where id = ${coast}`;
      const ash = await player("ash");
      expect((await migrate(ash, { region_id: coast })).statusCode).toBe(200);
    });
  });
});
