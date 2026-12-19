import { AUTH, yearDeadline } from "@civ/config";
import { createSession, findOrCreateUser } from "@civ/db";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../app";
import type { TurnSituation } from "./routes";

// Runs against a private database on a local Postgres: CI's service or Docker Compose.
const databaseUrl = process.env.DATABASE_URL;

const at = (iso: string) => new Date(iso);
/** The world's year 10 began just after midnight on 9 December. Its deadline is 00:00 on the 10th. */
const YEAR_STARTED = "2026-12-09T00:00:30Z";
const DEADLINE = "2026-12-10T00:00:00.000Z";
const WORLD_YEAR = 10;

describe.skipIf(!isLocalDatabase(databaseUrl))("a player's turn", () => {
  let database: TestDatabase;
  let app: FastifyInstance;
  let clock: Date;
  let situation: TurnSituation | null;
  let worldId: number;
  let homelandId: number;

  interface Player {
    cookie: string;
    characterId: number;
    lineageId: number;
  }

  /** A signed-in user with a lineage and, unless told otherwise, a living character. */
  async function player(
    name: string,
    character: { bornYear?: number; missedTurns?: number; dead?: boolean } | null = {},
  ): Promise<Player> {
    const found = await findOrCreateUser(database.db, { email: `${name}@example.com` });
    if (found.status !== "ok") throw new Error("could not create user");
    const token = await createSession(database.db, {
      userId: found.user.id,
      now: clock,
      ttlDays: 30,
    });
    const [lineage] = await database.sql`
      insert into lineages (user_id, name) values (${found.user.id}, ${name}) returning id
    `;
    let characterId = 0;
    if (character) {
      const died = character.dead ? WORLD_YEAR - 1 : null;
      const [row] = await database.sql`
        insert into characters
          (lineage_id, world_id, region_id, born_year, missed_turns, died_year, cause_of_death)
        values (${lineage!.id}, ${worldId}, ${homelandId}, ${character.bornYear ?? 1},
                ${character.missedTurns ?? 0}, ${died}, ${died ? "sickness" : null})
        returning id
      `;
      characterId = Number(row!.id);
    }
    return {
      cookie: `${AUTH.sessionCookie}=${token}`,
      characterId,
      lineageId: Number(lineage!.id),
    };
  }

  const getTurn = (who: Player | null) =>
    app.inject({ url: "/api/me/turn", headers: who ? { cookie: who.cookie } : {} });

  const put = (who: Player | null, payload: unknown) =>
    app.inject({
      method: "PUT",
      url: "/api/me/action",
      headers: who ? { cookie: who.cookie } : {},
      payload: payload as object,
    });

  const actionRows = (characterId?: number) =>
    characterId === undefined
      ? database.sql`select * from actions order by id`
      : database.sql`select * from actions where character_id = ${characterId} order by id`;

  const missedTurns = async (characterId: number) =>
    Number(
      (await database.sql`select missed_turns from characters where id = ${characterId}`)[0]!
        .missed_turns,
    );

  async function addRegion(name: string, discovered = true) {
    const [row] = await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered)
      values (${worldId}, ${name}, 'mountain', 100, ${discovered}) returning id
    `;
    // Every region here borders the homeland: a character can only move along a border.
    await database.sql`
      insert into region_links (region_a_id, region_b_id)
      values (${homelandId}, ${Number(row!.id)})
    `;
    return Number(row!.id);
  }

  beforeAll(async () => {
    // Several connections, so the simultaneous requests below really do overlap.
    database = await createTestDatabase(databaseUrl!, "api_turn", { connections: 4 });
  });

  beforeEach(async () => {
    await database.truncateAll();
    clock = at("2026-12-09T15:00:00Z");
    situation = null;

    const [world] = await database.sql`
      insert into worlds (number, seed, current_year, started_at)
      values (1, 42, ${WORLD_YEAR}, '2026-11-30T00:00:00Z') returning id
    `;
    worldId = Number(world!.id);
    await database.sql`
      insert into year_results (world_id, year, resolved_at)
      values (${worldId}, ${WORLD_YEAR - 1}, ${YEAR_STARTED})
    `;
    const [region] = await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered)
      values (${worldId}, 'Homeland', 'river_valley', 150, true) returning id
    `;
    homelandId = Number(region!.id);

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
      turn: {
        rules: async () => ({ childhoodYears: 3, missedTurnMultiplier: 2 }),
        yearDeadline: (started) =>
          yearDeadline(started, { appEnv: "production", yearIntervalMinutes: null }),
        situation: async () => situation,
      },
    });
  });

  afterEach(async () => {
    await app.close();
  });

  afterAll(async () => {
    await database.destroy();
  });

  describe("GET /api/me/turn", () => {
    it("returns the six actions, the deadline as the next 00:00 UTC, and the world year", async () => {
      const ash = await player("Ash", { missedTurns: 2 });
      const response = await getTurn(ash);

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.actions).toEqual(
        ["Work", "Explore", "Build", "Rest", "Learn", "Migrate"].map((label) => ({
          action_type: label.toLowerCase(),
          label,
          effect: expect.any(String),
          risk_note: expect.any(String),
          food_note: expect.stringMatching(/^Food: /),
          enabled: label !== "Migrate" && label !== "Build",
          reason:
            label === "Migrate"
              ? "There is nowhere to migrate to yet. Only one region has been discovered"
              : label === "Build"
                ? "Nothing can be built in the Stone Age"
                : null,
        })),
      );
      expect(body.actions).toHaveLength(6);
      expect(body.deadline_at).toBe(DEADLINE);
      expect(body.server_now).toBe(clock.toISOString());
      expect(body.world).toEqual({ year: WORLD_YEAR, era: 1 });
      expect(body.resolving).toBe(false);
      expect(body.character).toEqual({
        id: ash.characterId,
        born_year: 1,
        age: 9,
        region: { id: homelandId, name: "Homeland" },
        gold: 0,
        skill: null,
        missed_turns: 2,
        can_learn_from_year: 4,
      });
      expect(body.lineage).toEqual({ name: "Ash" });
      expect(body.missed_turn_multiplier).toBe(4);
      expect(body.goals).toEqual([]);
      expect(body.situation).toBeNull();
    });

    it("reports the default action Work and no action, and creates no row, when nothing is submitted", async () => {
      const ash = await player("Ash");
      const body = (await getTurn(ash)).json();
      expect(body.default_action).toBe("work");
      expect(body.default_action_label).toBe("Work");
      expect(body.action).toBeNull();
      expect(await actionRows()).toHaveLength(0);
    });

    it("shows the caller's own submitted action", async () => {
      const ash = await player("Ash");
      await put(ash, { action_type: "explore" });
      const body = (await getTurn(ash)).json();
      expect(body.action).toMatchObject({
        action_type: "explore",
        label: "Explore",
        dilemma_answer: null,
        target_region_id: null,
      });
    });

    it("enables Migrate and lists where to go once another region is discovered", async () => {
      const ash = await player("Ash");
      const hills = await addRegion("Hills");
      await addRegion("Unknown Lands", false);
      const body = (await getTurn(ash)).json();
      expect(
        body.actions.find((entry: { label: string }) => entry.label === "Migrate"),
      ).toMatchObject({
        enabled: true,
        reason: null,
      });
      expect(body.migrate_targets).toEqual([{ id: hills, name: "Hills" }]);
    });

    it("returns 404 with a clear code for a user with no living character", async () => {
      const queued = await player("Queued", null);
      const dead = await player("Dead", { dead: true });
      for (const who of [queued, dead]) {
        const response = await getTurn(who);
        expect(response.statusCode).toBe(404);
        expect(response.json().code).toBe("NO_LIVING_CHARACTER");
      }
    });

    it("returns 404 for a signed-in user with no lineage at all", async () => {
      const found = await findOrCreateUser(database.db, { email: "new@example.com" });
      if (found.status !== "ok") throw new Error("could not create user");
      const token = await createSession(database.db, {
        userId: found.user.id,
        now: clock,
        ttlDays: 30,
      });
      const response = await app.inject({
        url: "/api/me/turn",
        headers: { cookie: `${AUTH.sessionCookie}=${token}` },
      });
      expect(response.statusCode).toBe(404);
    });

    it("returns 401 when signed out", async () => {
      expect((await getTurn(null)).statusCode).toBe(401);
      expect((await put(null, { action_type: "work" })).statusCode).toBe(401);
    });
  });

  describe("PUT /api/me/action", () => {
    it("creates one row for the character and year, and a second PUT replaces it", async () => {
      const ash = await player("Ash");

      const first = await put(ash, { action_type: "Work" });
      expect(first.statusCode).toBe(200);
      expect(first.json()).toMatchObject({
        year: WORLD_YEAR,
        action: { action_type: "work", label: "Work" },
        missed_turns: 0,
      });
      let rows = await actionRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ action_type: "work", year: WORLD_YEAR });
      expect(Number(rows[0]!.character_id)).toBe(ash.characterId);

      clock = at("2026-12-09T16:00:00Z");
      const second = await put(ash, { action_type: "Rest" });
      expect(second.statusCode).toBe(200);
      rows = await actionRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]!.action_type).toBe("rest");
      expect(new Date(rows[0]!.submitted_at).toISOString()).toBe("2026-12-09T15:00:00.000Z");
      expect(new Date(rows[0]!.updated_at).toISOString()).toBe("2026-12-09T16:00:00.000Z");
    });

    it("is idempotent: the same body twice gives the same result and one row", async () => {
      const ash = await player("Ash");
      const first = await put(ash, { action_type: "explore" });
      const second = await put(ash, { action_type: "explore" });
      expect(second.statusCode).toBe(200);
      expect(second.json()).toEqual(first.json());
      expect(await actionRows()).toHaveLength(1);
    });

    it("keeps one row when the same player submits twice at the same moment", async () => {
      const ash = await player("Ash");
      const responses = await Promise.all([
        put(ash, { action_type: "work" }),
        put(ash, { action_type: "rest" }),
        put(ash, { action_type: "explore" }),
      ]);
      expect(responses.map((response) => response.statusCode)).toEqual([200, 200, 200]);
      expect(await actionRows()).toHaveLength(1);
    });

    it("sets missed_turns to 0, in the same transaction as the action", async () => {
      const ash = await player("Ash", { missedTurns: 4 });
      const birch = await player("Birch", { missedTurns: 3 });

      await put(ash, { action_type: "rest" });
      expect(await missedTurns(ash.characterId)).toBe(0);
      // And the year of the player's own last action is recorded.
      const [acted] = await database.sql`
        select last_action_year from characters where id = ${ash.characterId}
      `;
      expect(acted!.last_action_year).toBe(WORLD_YEAR);
      const [idle] = await database.sql`
        select last_action_year from characters where id = ${birch.characterId}
      `;
      expect(idle!.last_action_year).toBeNull();
      expect(await missedTurns(birch.characterId)).toBe(3);
      expect((await getTurn(ash)).json().character.missed_turns).toBe(0);

      // If the action cannot be stored, the count is not cleared either.
      await database.sql`
        alter table actions add constraint test_block check (action_type <> 'explore')
      `;
      try {
        const failed = await put(birch, { action_type: "explore" });
        expect(failed.statusCode).toBe(500);
        expect(await missedTurns(birch.characterId)).toBe(3);
        expect(await actionRows(birch.characterId)).toHaveLength(0);
      } finally {
        await database.sql`alter table actions drop constraint test_block`;
      }
    });

    it("does not clear missed_turns when the action is refused", async () => {
      const newborn = await player("Newborn", { bornYear: WORLD_YEAR, missedTurns: 2 });
      expect((await put(newborn, { action_type: "learn" })).statusCode).toBe(422);
      expect(await missedTurns(newborn.characterId)).toBe(2);
    });

    it("blocks Learn for a newborn with 422, while the other five work on day one", async () => {
      for (const [index, bornYear] of [WORLD_YEAR, WORLD_YEAR - 1, WORLD_YEAR - 2].entries()) {
        const newborn = await player(`Newborn${index}`, { bornYear });
        const learn = (await getTurn(newborn))
          .json()
          .actions.find((entry: { action_type: string }) => entry.action_type === "learn");
        expect(learn).toMatchObject({
          enabled: false,
          reason: "Newborns cannot learn for 3 years",
        });

        const response = await put(newborn, { action_type: "learn" });
        expect(response.statusCode).toBe(422);
        expect(response.json()).toEqual({
          code: "CHILDHOOD",
          message: "Newborns cannot learn for 3 years",
        });
        expect(await actionRows(newborn.characterId)).toHaveLength(0);
      }

      const hills = await addRegion("Hills");
      const dayOne = await player("DayOne", { bornYear: WORLD_YEAR });
      // Nothing can be built in the Stone Age.
      expect((await put(dayOne, { action_type: "build" })).json()).toMatchObject({
        code: "ACTION_UNAVAILABLE",
        message: "Nothing can be built in the Stone Age",
      });
      for (const body of [
        { action_type: "work" },
        { action_type: "explore" },
        { action_type: "rest" },
        { action_type: "migrate", target_region_id: hills },
      ]) {
        expect((await put(dayOne, body)).statusCode, body.action_type).toBe(200);
      }

      const threeYearsOld = await player("Grown", { bornYear: WORLD_YEAR - 3 });
      expect(
        (
          await put(threeYearsOld, {
            action_type: "learn",
            target_skill_id: "farming",
            learn_mode: "learn",
          })
        ).statusCode,
      ).toBe(200);
    });

    it("stores a dilemma answer of a or b when the situation is a dilemma", async () => {
      situation = { id: 7, kind: "dilemma" };
      const ash = await player("Ash");
      expect((await getTurn(ash)).json().situation).toEqual({ id: 7, kind: "dilemma" });

      for (const answer of ["a", "b"]) {
        const response = await put(ash, { action_type: "work", dilemma_answer: answer });
        expect(response.statusCode).toBe(200);
        expect(response.json().action.dilemma_answer).toBe(answer);
        expect((await actionRows())[0]!.dilemma_answer).toBe(answer);
      }

      // The answer is optional, and anything but a or b is refused.
      expect((await put(ash, { action_type: "work", dilemma_answer: "c" })).statusCode).toBe(400);
      expect((await actionRows())[0]!.dilemma_answer).toBe("b");
      expect((await put(ash, { action_type: "rest" })).statusCode).toBe(200);
      expect((await actionRows())[0]).toMatchObject({ action_type: "rest", dilemma_answer: null });
    });

    it("rejects a dilemma answer with 400 when the situation is not a dilemma", async () => {
      const ash = await player("Ash", { missedTurns: 1 });
      for (const current of [null, { id: 8, kind: "condition" } as const]) {
        situation = current;
        const response = await put(ash, { action_type: "work", dilemma_answer: "a" });
        expect(response.statusCode).toBe(400);
        expect(response.json().code).toBe("NO_DILEMMA");
      }
      expect(await actionRows()).toHaveLength(0);
      expect(await missedTurns(ash.characterId)).toBe(1);
    });

    it("accepts a submission at 23:59:59 and refuses one at 00:00:01 with 409 'Year is resolving'", async () => {
      const ash = await player("Ash", { missedTurns: 2 });
      const birch = await player("Birch", { missedTurns: 2 });

      clock = at("2026-12-09T23:59:59Z");
      expect((await put(ash, { action_type: "work" })).statusCode).toBe(200);

      for (const late of ["2026-12-10T00:00:00Z", "2026-12-10T00:00:01Z", "2026-12-10T09:00:00Z"]) {
        clock = at(late);
        const changed = await put(ash, { action_type: "rest" });
        const fresh = await put(birch, { action_type: "work" });
        for (const response of [changed, fresh]) {
          expect(response.statusCode).toBe(409);
          expect(response.json()).toEqual({ code: "YEAR_RESOLVING", message: "Year is resolving" });
        }
      }

      // Nothing changed: the earlier action stands, and no late one was stored.
      const rows = await actionRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]!.action_type).toBe("work");
      expect(await missedTurns(birch.characterId)).toBe(2);

      const turn = (await getTurn(birch)).json();
      expect(turn.resolving).toBe(true);
      expect(turn.deadline_at).toBe(DEADLINE);
    });

    it("opens again for the next year once the year has been resolved", async () => {
      const ash = await player("Ash");
      clock = at("2026-12-10T00:00:45Z");
      expect((await put(ash, { action_type: "work" })).statusCode).toBe(409);

      // What the resolver does when it finishes a year.
      await database.sql`
        insert into year_results (world_id, year, resolved_at)
        values (${worldId}, ${WORLD_YEAR}, '2026-12-10T00:00:40Z')
      `;
      await database.sql`update worlds set current_year = ${WORLD_YEAR + 1}`;

      const response = await put(ash, { action_type: "work" });
      expect(response.statusCode).toBe(200);
      expect(response.json().year).toBe(WORLD_YEAR + 1);
      expect((await getTurn(ash)).json().deadline_at).toBe("2026-12-11T00:00:00.000Z");
    });

    it("refuses with 409 while a tick run for the year is running, even before the deadline", async () => {
      const ash = await player("Ash", { missedTurns: 2 });
      await put(ash, { action_type: "work" });
      await database.sql`update characters set missed_turns = 2`;

      const [run] = await database.sql`
        insert into tick_runs (world_id, year) values (${worldId}, ${WORLD_YEAR}) returning id
      `;
      const response = await put(ash, { action_type: "rest" });
      expect(response.statusCode).toBe(409);
      expect(response.json().message).toBe("Year is resolving");
      expect((await actionRows())[0]!.action_type).toBe("work");
      expect(await missedTurns(ash.characterId)).toBe(2);
      expect((await getTurn(ash)).json().resolving).toBe(true);

      // A finished run, or a run for another year, does not close the year.
      await database.sql`
        update tick_runs set status = 'failed', finished_at = now(), error = 'test'
        where id = ${run!.id}
      `;
      await database.sql`
        insert into tick_runs (world_id, year, status, finished_at)
        values (${worldId}, ${WORLD_YEAR - 1}, 'finished', now())
      `;
      expect((await put(ash, { action_type: "rest" })).statusCode).toBe(200);
    });

    it("waits for a resolver that is starting, then refuses: the two never overlap", async () => {
      const ash = await player("Ash");
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));

      // What the resolver does first: lock the world, then record that it is running.
      const resolver = database.sql.begin(async (tx) => {
        await tx`select id from worlds where id = ${worldId} for update`;
        await tx`insert into tick_runs (world_id, year) values (${worldId}, ${WORLD_YEAR})`;
        await held;
      });
      await new Promise((resolve) => setTimeout(resolve, 100));

      let settled = false;
      const submission = put(ash, { action_type: "work" }).then((response) => {
        settled = true;
        return response;
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(settled).toBe(false);

      release();
      await resolver;
      const response = await submission;
      expect(response.statusCode).toBe(409);
      expect(await actionRows()).toHaveLength(0);
    });

    it("needs a discovered region other than the character's own to migrate", async () => {
      const ash = await player("Ash");

      // Only one region: unavailable.
      let response = await put(ash, { action_type: "migrate", target_region_id: homelandId });
      expect(response.statusCode).toBe(422);
      expect(response.json().code).toBe("ACTION_UNAVAILABLE");

      const hills = await addRegion("Hills");
      const hidden = await addRegion("Unknown Lands", false);

      response = await put(ash, { action_type: "migrate" });
      expect(response.json().code).toBe("MIGRATE_NEEDS_TARGET");
      for (const target of [homelandId, hidden, 999_999]) {
        response = await put(ash, { action_type: "migrate", target_region_id: target });
        expect(response.statusCode).toBe(422);
        expect(response.json().code).toBe("INVALID_TARGET_REGION");
      }
      expect(await actionRows()).toHaveLength(0);

      response = await put(ash, { action_type: "migrate", target_region_id: hills });
      expect(response.statusCode).toBe(200);
      expect(Number((await actionRows())[0]!.target_region_id)).toBe(hills);

      // Changing to another action clears the target.
      await put(ash, { action_type: "work" });
      expect((await actionRows())[0]!.target_region_id).toBeNull();
      expect((await put(ash, { action_type: "work", target_region_id: hills })).statusCode).toBe(
        422,
      );
    });

    it("stores Build with or without a target, when something is being built in the region", async () => {
      const ash = await player("Ash");
      expect((await put(ash, { action_type: "build" })).statusCode).toBe(422);
      expect(await actionRows()).toHaveLength(0);
      // Past the Stone Age, but with nothing to build yet.
      await database.sql`update worlds set era = 2`;
      const idle = await put(ash, { action_type: "build" });
      expect(idle.statusCode).toBe(422);
      expect(idle.json().message).toBe("Nothing is being built in your region just now");

      const [granary] = await database.sql`
        insert into projects (world_id, region_id, type, era_available, labour_required)
        select world_id, region_id, 'granary', 2, 10 from characters where id = ${ash.characterId}
        returning id
      `;
      const granaryId = Number(granary!.id);
      expect((await put(ash, { action_type: "build" })).statusCode).toBe(200);
      expect((await actionRows())[0]).toMatchObject({
        action_type: "build",
        target_project_id: null,
      });
      expect(
        (await put(ash, { action_type: "build", target_project_id: granaryId })).statusCode,
      ).toBe(200);
      expect(Number((await actionRows())[0]!.target_project_id)).toBe(granaryId);
      expect((await getTurn(ash)).json().build_targets).toEqual([
        { id: granaryId, type: "granary", name: "Granary" },
      ]);

      // A project that does not exist, or is finished, cannot be aimed at.
      const missing = await put(ash, { action_type: "build", target_project_id: granaryId + 50 });
      expect(missing.statusCode).toBe(400);
      expect(missing.json().code).toBe("INVALID_TARGET_PROJECT");
      await database.sql`update projects set state = 'complete', completed_year = 1`;
      expect(
        (await put(ash, { action_type: "build", target_project_id: granaryId })).statusCode,
      ).toBe(422);

      expect(
        (await put(ash, { action_type: "rest", target_project_id: granaryId })).statusCode,
      ).toBe(422);
    });

    it("returns 400 for a malformed body and changes nothing", async () => {
      const ash = await player("Ash", { missedTurns: 1 });
      for (const body of [
        {},
        { action_type: "dance" },
        { action_type: 3 },
        { action_type: "work", extra: true },
        { action_type: "migrate", target_region_id: "north" },
        { action_type: "build", target_project_id: -1 },
      ]) {
        const response = await put(ash, body);
        expect(response.statusCode, JSON.stringify(body)).toBe(400);
        expect(response.json().code).toBe("INVALID_ACTION");
      }
      expect(await actionRows()).toHaveLength(0);
      expect(await missedTurns(ash.characterId)).toBe(1);
    });

    it("returns 404 for a user with no living character, and stores nothing", async () => {
      const queued = await player("Queued", null);
      const dead = await player("Dead", { dead: true });
      for (const who of [queued, dead]) {
        const response = await put(who, { action_type: "work" });
        expect(response.statusCode).toBe(404);
        expect(response.json().code).toBe("NO_LIVING_CHARACTER");
      }
      expect(await actionRows()).toHaveLength(0);
    });
  });

  describe("missed turns and the briefing", () => {
    it("reports the multiplier as the ruleset's value to the power of the misses", async () => {
      const cases: [number, number][] = [
        [0, 1],
        [1, 2],
        [3, 8],
      ];
      for (const [misses, multiplier] of cases) {
        const who = await player(`Missed${misses}`, { missedTurns: misses });
        const body = (await getTurn(who)).json();
        expect(body.character.missed_turns).toBe(misses);
        expect(body.missed_turn_multiplier).toBe(multiplier);
      }
    });

    it("uses the stored learn-from year when a character has one", async () => {
      const ash = await player("Ash", { bornYear: WORLD_YEAR - 1 });
      await database.sql`update characters set learn_from_year = ${WORLD_YEAR}`;
      const body = (await getTurn(ash)).json();
      expect(body.character.can_learn_from_year).toBe(WORLD_YEAR);
      expect(
        (await put(ash, { action_type: "learn", target_skill_id: "farming", learn_mode: "learn" }))
          .statusCode,
      ).toBe(200);
    });

    it("shows the briefing as unseen until it is dismissed, once, for that character only", async () => {
      const ash = await player("Ash");
      const birch = await player("Birch");
      expect((await getTurn(ash)).json().briefing_seen).toBe(false);

      const seen = () =>
        app.inject({
          method: "PUT",
          url: "/api/me/briefing-seen",
          headers: { cookie: ash.cookie },
        });
      expect((await seen()).json()).toEqual({ briefing_seen: true });
      expect((await seen()).statusCode).toBe(200);

      expect((await getTurn(ash)).json().briefing_seen).toBe(true);
      expect((await getTurn(birch)).json().briefing_seen).toBe(false);
    });

    it("refuses to mark a briefing for someone with no living character, or signed out", async () => {
      const queued = await player("Queued", null);
      const response = await app.inject({
        method: "PUT",
        url: "/api/me/briefing-seen",
        headers: { cookie: queued.cookie },
      });
      expect(response.statusCode).toBe(404);
      expect((await app.inject({ method: "PUT", url: "/api/me/briefing-seen" })).statusCode).toBe(
        401,
      );
    });
  });

  describe("privacy", () => {
    it("never shows one player another player's action, or any count of choices", async () => {
      const ash = await player("Ash");
      const birch = await player("Birch");
      await put(ash, { action_type: "explore" });

      const birchTurn = await getTurn(birch);
      expect(birchTurn.json().action).toBeNull();
      expect(birchTurn.body).not.toContain('explore","label":"Explore","dilemma');

      const birchPut = await put(birch, { action_type: "rest" });
      expect(Object.keys(birchPut.json()).sort()).toEqual([
        "action",
        "missed_turns",
        "pending_learn",
        "year",
      ]);
      expect(birchPut.json().action.action_type).toBe("rest");

      // Each player's row is their own.
      expect((await actionRows(ash.characterId))[0]!.action_type).toBe("explore");
      expect((await actionRows(birch.characterId))[0]!.action_type).toBe("rest");

      // The turn has exactly these fields: nothing aggregated across players.
      expect(Object.keys((await getTurn(ash)).json()).sort()).toEqual([
        "action",
        "actions",
        "briefing_seen",
        "build_targets",
        "character",
        "contributions",
        "deadline_at",
        "default_action",
        "default_action_label",
        "goals",
        "last_dilemma",
        "learn_options",
        "lineage",
        "migrate_targets",
        "missed_turn_multiplier",
        "resolving",
        "server_now",
        "situation",
        "warnings",
        "world",
      ]);
    });

    it("has no route that reads actions other than the caller's own turn", async () => {
      const ash = await player("Ash");
      for (const url of [
        "/api/actions",
        "/api/me/actions",
        "/api/world/actions",
        "/api/me/action",
      ]) {
        expect((await app.inject({ url, headers: { cookie: ash.cookie } })).statusCode).toBe(404);
      }
    });
  });
});
