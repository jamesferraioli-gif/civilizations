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

describe.skipIf(!isLocalDatabase(databaseUrl))("shared projects over the API", () => {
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

  const donate = (who: Player | null, id: number, payload: object) =>
    app.inject({
      method: "POST",
      url: `/api/projects/${id}/donate`,
      headers: who ? { cookie: who.cookie } : {},
      payload,
    });
  const list = async (who?: Player) =>
    (await app.inject({ url: "/api/projects", headers: who ? { cookie: who.cookie } : {} })).json();
  const goldOf = async (who: Player) =>
    (await database.sql`select gold from characters where id = ${who.characterId}`)[0]!.gold;
  const ledger = (who: Player) =>
    database.sql`
      select amount, reason, year from gold_entries
      where character_id = ${who.characterId} and reason = 'donation' order by id
    `;
  const given = () =>
    database.sql`select lineage_id, labour, gold, year from project_contributions order by id`;
  const project = async (id = granaryId) =>
    (await database.sql`select * from projects where id = ${id}`)[0]!;
  const setState = (state: string, id = granaryId) =>
    database.sql`update projects set state = ${state}, completed_year = 5 where id = ${id}`;

  beforeAll(async () => {
    // More than one connection, so two requests can truly run at the same time.
    database = await createTestDatabase(databaseUrl!, "api_projects", { connections: 4 });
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

  describe("POST /api/projects/:id/donate", () => {
    it("takes the gold through the ledger, records the gift, and moves the project forward", async () => {
      const ash = await player("ash", { gold: 10 });
      const response = await donate(ash, granaryId, { amount: 4 });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        balance: 6,
        project: { id: granaryId, progress: 4, labour_required: 40, progress_percent: 10 },
        given_this_year: 4,
      });
      expect(await goldOf(ash)).toBe(6);
      expect(await ledger(ash)).toEqual([{ amount: -4, reason: "donation", year: YEAR }]);
      expect(await given()).toEqual([
        { lineage_id: String(ash.lineageId), labour: 0, gold: 4, year: YEAR },
      ]);
      expect((await project()).progress).toBe(4 * RULESET_DEFAULTS.projectDefinitions.goldToLabour);
    });

    it("adds a second gift in the same year to the same row", async () => {
      const ash = await player("ash", { gold: 10 });
      await donate(ash, granaryId, { amount: 4 });
      const again = await donate(ash, granaryId, { amount: 3 });
      expect(again.json()).toMatchObject({ balance: 3, given_this_year: 7 });
      expect(await given()).toHaveLength(1);
      expect((await given())[0]).toMatchObject({ gold: 7 });
      expect(await ledger(ash)).toHaveLength(2);
    });

    it("refuses more than the giver has, nothing, a negative or a part of a coin, and changes nothing", async () => {
      const ash = await player("ash", { gold: 10 });
      for (const amount of [11, 0, -3, 2.5, "4", null]) {
        const response = await donate(ash, granaryId, { amount });
        expect(response.statusCode, String(amount)).toBe(400);
        expect(response.json().message, String(amount)).toBeTruthy();
      }
      expect((await donate(ash, granaryId, {})).statusCode).toBe(400);
      expect(await goldOf(ash)).toBe(10);
      expect(await ledger(ash)).toHaveLength(0);
      expect(await given()).toHaveLength(0);
      expect((await project()).progress).toBe(0);
    });

    it("refuses a project that is finished, ruined or destroyed, or that does not exist", async () => {
      const ash = await player("ash", { gold: 10 });
      for (const state of ["complete", "decaying", "ruined", "destroyed"]) {
        await setState(state);
        const response = await donate(ash, granaryId, { amount: 1 });
        expect(response.statusCode, state).toBe(400);
        expect(response.json().code, state).toBe("PROJECT_NOT_OPEN");
      }
      expect((await donate(ash, granaryId + 99, { amount: 1 })).statusCode).toBe(400);
      expect((await donate(ash, "x" as never, { amount: 1 })).statusCode).toBe(400);
      expect(await goldOf(ash)).toBe(10);
      expect(await given()).toHaveLength(0);
    });

    it("turns away the dead, the waiting and the signed-out", async () => {
      const gone = await player("gone", { living: false });
      expect((await donate(gone, granaryId, { amount: 1 })).statusCode).toBe(403);
      expect((await donate(null, granaryId, { amount: 1 })).statusCode).toBe(401);
      expect(await given()).toHaveLength(0);
    });

    it("takes no recipient: gold can only go to a project", async () => {
      const ash = await player("ash", { gold: 10 });
      const birch = await player("birch", { gold: 0 });
      for (const extra of [
        { to: birch.lineageId },
        { lineage_id: birch.lineageId },
        { character_id: birch.characterId },
        { recipient: "birch" },
      ]) {
        const response = await donate(ash, granaryId, { amount: 2, ...extra });
        expect(response.statusCode, JSON.stringify(extra)).toBe(400);
      }
      expect(await goldOf(ash)).toBe(10);
      expect(await goldOf(birch)).toBe(0);
    });

    it("cannot spend the same gold twice when two gifts of everything arrive at once", async () => {
      const ash = await player("ash", { gold: 10 });
      const results = await Promise.all([
        donate(ash, granaryId, { amount: 10 }),
        donate(ash, granaryId, { amount: 10 }),
      ]);
      expect(results.map((response) => response.statusCode).sort()).toEqual([200, 400]);
      expect(await goldOf(ash)).toBe(0);
      expect(await ledger(ash)).toHaveLength(1);
      expect((await given())[0]).toMatchObject({ gold: 10 });
      expect((await project()).progress).toBe(10);
    });

    it("is not given back when the giver dies: the gift stays on the roll", async () => {
      const ash = await player("ash", { gold: 10 });
      await donate(ash, granaryId, { amount: 4 });
      await database.sql`
        update characters set died_year = ${YEAR}, cause_of_death = 'sickness', gold = 0
        where id = ${ash.characterId}
      `;
      const listed = await list();
      expect(listed.projects[0].roll).toEqual([
        { rank: 1, lineage_id: ash.lineageId, lineage: "ash", labour: 0, gold: 4 },
      ]);
      expect((await project()).progress).toBe(4);
      expect(await ledger(ash)).toEqual([{ amount: -4, reason: "donation", year: YEAR }]);
    });
  });

  describe("GET /api/projects", () => {
    it("shows anyone every project: its region, progress and what it does", async () => {
      const response = await app.inject({ url: "/api/projects" });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        world: { number: 3, year: YEAR, era: 3 },
        projects: [
          {
            id: granaryId,
            type: "granary",
            name: "Granary",
            benefit: expect.stringContaining("food"),
            region: { id: homelandId, name: "Homeland" },
            era_available: 2,
            labour_required: 40,
            progress: 0,
            progress_percent: 0,
            state: "open",
            completed_year: null,
            strength: 1,
            upkeep: null,
            roll: [],
          },
        ],
      });
    });

    it("gives a finished project an upkeep line, with the share of builders needed and the share there is", async () => {
      await setState("decaying");
      await database.sql`update projects set strength = 0.6`;
      await player("mason", { skillId: "masonry" });
      await player("ash");
      await player("birch");
      await player("cedar");
      const [granary] = (await list()).projects;
      expect(granary.upkeep).toEqual({
        status: "decaying",
        required_builder_share: RULESET_DEFAULTS.projectDefinitions.minBuilderShare,
        builder_share: 0.25,
      });
      expect(granary.strength).toBe(0.6);
      await setState("ruined");
      expect((await list()).projects[0].upkeep.status).toBe("ruin");
      await setState("destroyed");
      expect((await list()).projects[0].upkeep).toBeNull();
    });

    it("orders the roll by labour plus gold, largest first, each lineage once", async () => {
      const [ash, birch, cedar] = [
        await player("ash"),
        await player("birch"),
        await player("cedar"),
      ];
      await database.sql`
        insert into project_contributions (project_id, lineage_id, labour, gold, year) values
          (${granaryId}, ${ash.lineageId}, 3, 0, 7),
          (${granaryId}, ${ash.lineageId}, 2, 1, 8),
          (${granaryId}, ${birch.lineageId}, 0, 9, 8),
          (${granaryId}, ${cedar.lineageId}, 1, 0, 8)
      `;
      expect((await list()).projects[0].roll).toEqual([
        { rank: 1, lineage_id: birch.lineageId, lineage: "birch", labour: 0, gold: 9 },
        { rank: 2, lineage_id: ash.lineageId, lineage: "ash", labour: 5, gold: 1 },
        { rank: 3, lineage_id: cedar.lineageId, lineage: "cedar", labour: 1, gold: 0 },
      ]);
    });

    it("never shows who is building this year: this year's labour is off the roll until the year is over", async () => {
      const [ash, birch] = [await player("ash"), await player("birch")];
      await database.sql`
        insert into actions (character_id, year, action_type, target_project_id)
        values (${ash.characterId}, ${YEAR}, 'build', ${granaryId})
      `;
      // Even a labour row for the open year, should one exist, is not read out.
      await database.sql`
        insert into project_contributions (project_id, lineage_id, labour, gold, year)
        values (${granaryId}, ${ash.lineageId}, 2, 0, ${YEAR})
      `;
      for (const who of [undefined, birch]) {
        const body = await list(who);
        expect(body.projects[0].roll).toEqual([]);
        expect(JSON.stringify(body)).not.toMatch(/action|target|"gold_balance"|character/i);
      }
    });

    it("holds no balance, action or character of anyone", async () => {
      const ash = await player("ash", { gold: 777 });
      await donate(ash, granaryId, { amount: 5 });
      const text = JSON.stringify(await list());
      expect(text).not.toContain("777");
      expect(text).not.toContain("772");
      expect(text).not.toMatch(/character|action_type|email/);
    });
  });

  describe("a player's own turn", () => {
    it("shows what they have put into each project, and nobody else's", async () => {
      const ash = await player("ash", { gold: 10 });
      const birch = await player("birch", { gold: 10 });
      await donate(ash, granaryId, { amount: 4 });
      await donate(birch, granaryId, { amount: 9 });
      const turn = (
        await app.inject({ url: "/api/me/turn", headers: { cookie: ash.cookie } })
      ).json();
      expect(turn.contributions).toEqual([{ project_id: granaryId, labour: 0, gold: 4 }]);
      expect(turn.build_targets).toEqual([{ id: granaryId, type: "granary", name: "Granary" }]);
      expect(turn.character.gold).toBe(6);
    });
  });
});
