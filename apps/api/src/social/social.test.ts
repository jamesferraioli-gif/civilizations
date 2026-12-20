import { AUTH, yearDeadline } from "@civ/config";
import { createSession, findOrCreateUser, seedCatalogues } from "@civ/db";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import { RULESET_DEFAULTS } from "@civ/rules";
import type { AddressInfo } from "node:net";
import type { YearResolvedEvent } from "@civ/db";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../app";

// Runs against a private database on a local Postgres: CI's service or Docker Compose.
const databaseUrl = process.env.DATABASE_URL;
const YEAR = 10;

describe.skipIf(!isLocalDatabase(databaseUrl))(
  "lineage cards, following, search, rankings and guesses over the API",
  () => {
    let database: TestDatabase;
    let app: FastifyInstance;
    let worldId: number;
    let homelandId: number;
    /** Announces a resolved year to the event stream, as the worker's notice does. */
    let announce: (event: YearResolvedEvent) => void;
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
      database = await createTestDatabase(databaseUrl!, "api_social");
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
        events: {
          db: database.db,
          now: () => clock,
          source: {
            subscribe: async (onYearResolved) => {
              announce = onYearResolved;
              return async () => {};
            },
          },
        },
        turn: {
          rules: async () => ({ childhoodYears: 3, missedTurnMultiplier: 2 }),
          yearDeadline: deadline,
        },
      });
    });
    afterEach(async () => {
      await app.close();
    });

    /** Words that must never appear in what these routes send. */
    const PRIVATE = /action_type|dilemma|gold|amount|email|missed/i;
    const as = (who: Player) => ({ cookie: who.cookie });
    const card = async (id: number, who?: Player) =>
      app.inject({ url: `/api/lineages/${id}`, headers: who ? as(who) : {} });
    async function queued(name: string, joined = "2026-12-01T00:00:00Z") {
      const who = await player(name, { living: false });
      await database.sql`
      insert into queue_entries (lineage_id, world_id, joined_at)
      values (${who.lineageId}, ${worldId}, ${joined})
    `;
      return who;
    }
    async function chronicleEntry(
      year: number,
      kind: string,
      ref: string,
      data: object = {},
      lineageIds: number[] = [],
    ) {
      const [row] = await database.sql`
      insert into chronicle_entries (world_id, year, kind, event_ref, text, lineage_ids, data)
      values (${worldId}, ${year}, ${kind}, ${ref}, ${`Year ${year}: ${kind} ${ref}.`}, ${lineageIds},
        ${JSON.stringify(data)}::jsonb)
      returning id
    `;
      return Number(row!.id);
    }

    describe("GET /api/lineages/:id", () => {
      it("shows a living lineage's region, skill by name and level, and its record", async () => {
        const [skill] = await database.sql`select id, name from skills order by id limit 1`;
        const ash = await player("ash", { gold: 777, skillId: String(skill!.id) });
        await database.sql`
        update lineages set lives = 3, longest_life = 41, eras_witnessed = 2, die_offs_survived = 4,
          goals_completed = 5, discoveries = 6, projects_contributed = 7
        where id = ${ash.lineageId}
      `;
        const response = await card(ash.lineageId);
        expect(response.statusCode).toBe(200);
        expect(response.json()).toMatchObject({
          id: ash.lineageId,
          name: "ash",
          status: "living",
          standing: "living",
          life: {
            years: YEAR - 1,
            region_id: homelandId,
            region_name: "Homeland",
            skill: skill!.name,
            skill_level: 1,
          },
          lives: 3,
          longest_life: 41,
          eras_witnessed: 2,
          die_offs_survived: 4,
          goals_completed: 5,
          discoveries: 6,
          projects_contributed: 7,
          viewer: null,
        });
        expect(response.body).not.toMatch(PRIVATE);
        expect(response.body).not.toContain("777");
      });

      it("shows no region or skill for a lineage that is waiting or dead, and says which", async () => {
        const waiting = await queued("waiting");
        const dead = await player("dead", { living: false });
        expect((await card(waiting.lineageId)).json()).toMatchObject({
          status: "queued",
          standing: "waiting",
          life: null,
          queue_position: 1,
        });
        expect((await card(dead.lineageId)).json()).toMatchObject({
          status: "dead",
          standing: "dead",
          life: null,
          queue_position: null,
        });
      });

      it("tells a signed-in reader whether the lineage is theirs and whether they follow it", async () => {
        const ash = await player("ash");
        const birch = await player("birch");
        expect((await card(ash.lineageId, ash)).json().viewer).toEqual({
          own: true,
          following: false,
        });
        expect((await card(birch.lineageId, ash)).json().viewer).toEqual({
          own: false,
          following: false,
        });
        await app.inject({
          method: "POST",
          url: `/api/lineages/${birch.lineageId}/follow`,
          headers: as(ash),
        });
        expect((await card(birch.lineageId, ash)).json().viewer).toEqual({
          own: false,
          following: true,
        });
        // Following is the follower's own business: nobody else is told.
        expect((await card(birch.lineageId, birch)).json().viewer).toEqual({
          own: true,
          following: false,
        });
      });

      it("is not there for a lineage that has been removed", async () => {
        const gone = await player("gone");
        await database.sql`update lineages set retired_at = now() where id = ${gone.lineageId}`;
        expect((await card(gone.lineageId)).statusCode).toBe(404);
      });
    });

    describe("following", () => {
      const follow = (id: number, who?: Player, method: "POST" | "DELETE" = "POST") =>
        app.inject({ method, url: `/api/lineages/${id}/follow`, headers: who ? as(who) : {} });
      const rows = async () =>
        (await database.sql`select user_id, lineage_id from follows order by id`).length;

      it("needs a sign-in", async () => {
        const ash = await player("ash");
        expect((await follow(ash.lineageId)).statusCode).toBe(401);
        expect((await follow(ash.lineageId, undefined, "DELETE")).statusCode).toBe(401);
      });

      it("follows once however many times it is asked, and unfollows the same way", async () => {
        const ash = await player("ash");
        const birch = await player("birch");
        for (let i = 0; i < 3; i++) {
          const response = await follow(birch.lineageId, ash);
          expect(response.statusCode).toBe(200);
          expect(response.json()).toEqual({ following: true });
        }
        expect(await rows()).toBe(1);
        for (let i = 0; i < 2; i++) {
          const response = await follow(birch.lineageId, ash, "DELETE");
          expect(response.statusCode).toBe(200);
          expect(response.json()).toEqual({ following: false });
        }
        expect(await rows()).toBe(0);
      });

      it("refuses a player's own lineage, and one that is not there", async () => {
        const ash = await player("ash");
        const own = await follow(ash.lineageId, ash);
        expect(own.statusCode).toBe(400);
        expect(own.json().code).toBe("OWN_LINEAGE");
        expect((await follow(99999, ash)).statusCode).toBe(404);
        expect(await rows()).toBe(0);
      });
    });

    describe("reporting", () => {
      const report = (id: number, who: Player | undefined, reason: unknown = "A rude name") =>
        app.inject({
          method: "POST",
          url: `/api/lineages/${id}/report`,
          headers: who ? as(who) : {},
          payload: { reason },
        });

      it("needs a sign-in and a reason", async () => {
        const ash = await player("ash");
        const birch = await player("birch");
        expect((await report(birch.lineageId, undefined)).statusCode).toBe(401);
        expect((await report(birch.lineageId, ash, "")).statusCode).toBe(400);
        expect((await report(birch.lineageId, ash, "x".repeat(501))).statusCode).toBe(400);
        expect((await report(ash.lineageId, ash)).statusCode).toBe(400);
      });

      it("records a report, and returns the same one if the player reports again while it is open", async () => {
        const ash = await player("ash");
        const birch = await player("birch");
        const first = await report(birch.lineageId, ash);
        expect(first.statusCode).toBe(201);
        expect(first.json()).toMatchObject({ report: { status: "open" }, already_reported: false });
        const again = await report(birch.lineageId, ash, "Still rude");
        expect(again.statusCode).toBe(200);
        expect(again.json()).toMatchObject({
          report: { id: first.json().report.id },
          already_reported: true,
        });
        const stored =
          await database.sql`select reason, status, reporter_user_id from lineage_reports`;
        expect(stored).toHaveLength(1);
        expect(stored[0]).toMatchObject({ reason: "A rude name", status: "open" });
      });

      it("refuses a sixth report inside an hour", async () => {
        const ash = await player("ash");
        for (let i = 0; i < 5; i++) {
          const target = await player(`target${i}`);
          expect((await report(target.lineageId, ash)).statusCode).toBe(201);
        }
        const sixth = await report((await player("sixth")).lineageId, ash);
        expect(sixth.statusCode).toBe(429);
        expect(sixth.json().code).toBe("TOO_MANY_REPORTS");
        // An hour on, they may report again.
        await database.sql`update lineage_reports set created_at = created_at - interval '61 minutes'`;
        expect((await report((await player("later")).lineageId, ash)).statusCode).toBe(201);
      });
    });

    describe("GET /api/search", () => {
      const search = (query: string) => app.inject({ url: `/api/search?${query}` });

      it("refuses fewer than two letters", async () => {
        expect((await search("q=a")).statusCode).toBe(400);
        expect((await search("q=")).statusCode).toBe(400);
        expect((await search("q=%20a%20")).statusCode).toBe(400);
        expect((await search("q=ab&type=people")).statusCode).toBe(400);
      });

      it("finds lineages whatever the case, names that start with the text first, twenty at most", async () => {
        await player("Greenash");
        const ash = await player("Ashford");
        for (let i = 0; i < 24; i++) await player(`Ashling${String(i).padStart(2, "0")}`);
        const { results } = (await search("q=ASH&type=lineages")).json();
        expect(results).toHaveLength(20);
        expect(results[0]).toEqual({
          kind: "lineage",
          id: ash.lineageId,
          name: "Ashford",
          region_id: homelandId,
          link: `/lineages/${ash.lineageId}`,
        });
        expect(results.every((hit: { name: string }) => /^ash/i.test(hit.name))).toBe(true);
        const all = (await search("q=greenash")).json().results;
        expect(all.map((hit: { name: string }) => hit.name)).toEqual(["Greenash"]);
      });

      it("never finds a lineage that was removed or anonymised", async () => {
        const gone = await player("Ashgone");
        await database.sql`
        update lineages set retired_at = now(), name = 'Departed #' || id where id = ${gone.lineageId}
      `;
        expect((await search("q=ashgone")).json().results).toEqual([]);
        expect((await search("q=departed")).json().results).toEqual([]);
      });

      it("finds a project by what it is, with its id, type, region and state", async () => {
        const [granary] = await database.sql`
        insert into projects (world_id, region_id, type, era_available, labour_required)
        values (${worldId}, ${homelandId}, 'granary', 2, 40) returning id
      `;
        const { results } = (await search("q=gran&type=projects")).json();
        expect(results).toEqual([
          {
            kind: "project",
            id: Number(granary!.id),
            name: "Granary",
            type: "granary",
            region_id: homelandId,
            region_name: "Homeland",
            state: "open",
            link: "/projects",
          },
        ]);
        expect((await search("q=gran&type=lineages")).json().results).toEqual([]);
      });

      it("finds a monument by where it stands or its year, with a link to it", async () => {
        await chronicleEntry(7, "cataclysm", "plague", { name: "Plague" });
        const [stone] = await database.sql`
        insert into monuments (world_id, year, event_ref, region_id, toll_pct, lineage_ids)
        values (${worldId}, 7, 'plague', ${homelandId}, 0.31, '{}') returning id
      `;
        const expected = {
          kind: "monument",
          id: Number(stone!.id),
          name: "Monument of year 7, world 3",
          year: 7,
          region_id: homelandId,
          region_name: "Homeland",
          link: `/monuments/${stone!.id}`,
        };
        expect((await search("q=homel&type=monuments")).json().results).toEqual([expected]);
        expect((await search("q=plague")).json().results).toEqual([expected]);
      });

      it("sends no gold, action, dilemma answer or email", async () => {
        await player("Ashrich", { gold: 777 });
        const response = await search("q=ash");
        expect(response.json().results).toHaveLength(1);
        expect(response.body).not.toMatch(PRIVATE);
        expect(response.body).not.toContain("777");
        expect(response.body).not.toContain("example.com");
      });

      it("refuses a thirty-first search inside a minute from one address", async () => {
        for (let i = 0; i < 30; i++) expect((await search("q=ash")).statusCode).toBe(200);
        expect((await search("q=ash")).statusCode).toBe(429);
      });
    });

    describe("GET /api/rankings", () => {
      const ranking = (query: string) => app.inject({ url: `/api/rankings?${query}` });
      const FILTERS = [
        ["oldest_living", null],
        ["longest_life", "longest_life"],
        ["most_discoveries", "discoveries"],
        ["most_lives", "lives"],
        ["most_eras_witnessed", "eras_witnessed"],
        ["most_die_offs_survived", "die_offs_survived"],
        ["most_goals", "goals_completed"],
      ] as const;

      it("ranks by each filter, largest first, with the lineage, its region and the value", async () => {
        const ash = await player("ash");
        const birch = await player("birch");
        for (const [filter, column] of FILTERS) {
          if (column) {
            await database.sql`update lineages set ${database.sql(column)} = 50 where id = ${birch.lineageId}`;
            await database.sql`update lineages set ${database.sql(column)} = 20 where id = ${ash.lineageId}`;
          }
          const response = await ranking(`filter=${filter}`);
          expect(response.statusCode).toBe(200);
          const body = response.json();
          expect(body).toMatchObject({ filter, scope: "world" });
          if (column) {
            expect(body.entries).toEqual([
              {
                lineage_id: birch.lineageId,
                lineage_name: "birch",
                value: 50,
                region_id: homelandId,
                world_number: 3,
              },
              {
                lineage_id: ash.lineageId,
                lineage_name: "ash",
                value: 20,
                region_id: homelandId,
                world_number: 3,
              },
            ]);
          } else {
            expect(body.entries).toHaveLength(2);
            expect(body.entries[0].value).toBe(YEAR - 1);
          }
          expect(response.body).not.toMatch(PRIVATE);
        }
      });

      it("keeps to one world unless all worlds are asked for, and says which world each is from", async () => {
        const ash = await player("ash");
        await database.sql`update lineages set discoveries = 4 where id = ${ash.lineageId}`;
        // A lineage whose only life was in an earlier world.
        const [old] = await database.sql`
        insert into worlds (number, seed, current_year, era, status, ended_at, started_at)
        values (1, 1, 80, 1, 'ended', '2026-11-01T00:00:00Z', '2026-10-01T00:00:00Z') returning id
      `;
        const [region] = await database.sql`
        insert into regions (world_id, name, terrain, capacity, discovered)
        values (${old!.id}, 'Old home', 'coast', 100, true) returning id
      `;
        const elder = await player("elder", { living: false });
        await database.sql`
        update characters set world_id = ${old!.id}, region_id = ${region!.id}
        where lineage_id = ${elder.lineageId}
      `;
        await database.sql`update lineages set discoveries = 9 where id = ${elder.lineageId}`;

        const here = (await ranking("filter=most_discoveries")).json().entries;
        expect(here.map((row: { lineage_name: string }) => row.lineage_name)).toEqual(["ash"]);
        const there = (await ranking(`filter=most_discoveries&worldId=${old!.id}`)).json().entries;
        expect(there.map((row: { lineage_name: string }) => row.lineage_name)).toEqual(["elder"]);
        const all = (await ranking("filter=most_discoveries&scope=all_worlds")).json();
        expect(all.scope).toBe("all_worlds");
        expect(all.entries).toEqual([
          {
            lineage_id: elder.lineageId,
            lineage_name: "elder",
            value: 9,
            region_id: null,
            world_number: 1,
          },
          {
            lineage_id: ash.lineageId,
            lineage_name: "ash",
            value: 4,
            region_id: homelandId,
            world_number: 3,
          },
        ]);
      });

      it("returns a hundred rows at most, and never a bot or a removed lineage", async () => {
        await database.sql`
        with people as (
          insert into users (email) select 'r' || n || '@example.com' from generate_series(1, 130) n
          returning id, email
        )
        insert into lineages (user_id, name, lives)
        select id, split_part(email, '@', 1), 5 from people
      `;
        await database.sql`
        insert into characters (lineage_id, world_id, region_id, born_year, died_year, cause_of_death)
        select id, ${worldId}, ${homelandId}, 1, 2, 'sickness' from lineages
      `;
        await database.sql`update lineages set is_bot = true, lives = 900 where name = 'r1'`;
        await database.sql`update lineages set retired_at = now(), lives = 900 where name = 'r2'`;
        expect((await ranking("filter=most_lives&limit=101")).statusCode).toBe(400);
        const { entries } = (await ranking("filter=most_lives&limit=100")).json();
        expect(entries).toHaveLength(100);
        expect(entries.every((row: { value: number }) => row.value === 5)).toBe(true);
        expect((await ranking("filter=most_lives")).json().entries).toHaveLength(10);
      });

      it("refuses a filter or scope it does not know, and still reads the older name", async () => {
        expect((await ranking("filter=richest")).statusCode).toBe(400);
        expect((await ranking("filter=most_lives&scope=galaxy")).statusCode).toBe(400);
        expect((await ranking("")).statusCode).toBe(400);
        expect((await ranking("kind=most_lives")).json()).toMatchObject({ filter: "most_lives" });
      });
    });

    describe("GET /api/monuments/:id", () => {
      it("shows what a monument remembers and names the lineages lost that can still be named", async () => {
        const ash = await player("ash");
        const gone = await player("gone");
        await database.sql`update lineages set retired_at = now() where id = ${gone.lineageId}`;
        await chronicleEntry(7, "cataclysm", "plague", { name: "Plague" });
        const [stone] = await database.sql`
        insert into monuments (world_id, year, event_ref, region_id, toll_pct, lineage_ids)
        values (${worldId}, 7, 'plague', ${homelandId}, 0.31, ${[ash.lineageId, gone.lineageId]})
        returning id
      `;
        const response = await app.inject({ url: `/api/monuments/${stone!.id}` });
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({
          id: Number(stone!.id),
          world_number: 3,
          year: 7,
          region_id: homelandId,
          region_name: "Homeland",
          toll_pct: 0.31,
          kind: "cataclysm",
          text: "Year 7: cataclysm plague.",
          lost: [{ lineage_id: ash.lineageId, name: "ash" }],
          lost_count: 2,
        });
        expect((await app.inject({ url: "/api/monuments/99999" })).statusCode).toBe(404);
      });
    });

    describe("guesses from the line", () => {
      const predict = (who: Player | undefined, payload: unknown) =>
        app.inject({
          method: "POST",
          url: "/api/me/prediction",
          headers: who ? as(who) : {},
          payload: payload as object,
        });
      const GUESS = { kind: "die_off_this_year", answer: true };

      it("needs a sign-in, and is not for the living", async () => {
        expect((await predict(undefined, GUESS)).statusCode).toBe(401);
        const alive = await player("alive");
        const response = await predict(alive, GUESS);
        expect(response.statusCode).toBe(403);
        expect(response.json().code).toBe("LIVING");
        expect(await database.sql`select 1 from predictions`).toHaveLength(0);
      });

      it("takes one guess a game year from someone waiting", async () => {
        const waiting = await queued("waiting");
        const first = await predict(waiting, GUESS);
        expect(first.statusCode).toBe(201);
        expect(first.json().prediction).toMatchObject({
          year: YEAR,
          kind: "die_off_this_year",
          answer: true,
          resolved: false,
          correct: null,
          resolves_by_year: YEAR,
        });
        const second = await predict(waiting, { kind: "era_advance_within_10", answer: false });
        expect(second.statusCode).toBe(409);
        expect(second.json()).toMatchObject({
          code: "ALREADY_PREDICTED",
          prediction: { kind: "die_off_this_year", answer: true },
        });
        expect(await database.sql`select 1 from predictions`).toHaveLength(1);

        // A new game year, a new guess.
        await database.sql`update worlds set current_year = ${YEAR + 1} where id = ${worldId}`;
        const next = await predict(waiting, { kind: "era_advance_within_10", answer: false });
        expect(next.statusCode).toBe(201);
        expect(next.json().prediction).toMatchObject({
          year: YEAR + 1,
          resolves_by_year: YEAR + 10,
        });
      });

      it("refuses a guess it cannot read", async () => {
        const waiting = await queued("waiting");
        expect((await predict(waiting, { kind: "meteor", answer: true })).statusCode).toBe(400);
        expect((await predict(waiting, { kind: "die_off_this_year" })).statusCode).toBe(400);
        expect((await predict(waiting, { ...GUESS, answer: "yes" })).statusCode).toBe(400);
      });

      it("shows the waiting their guesses and foresight with the queue, and nobody else's", async () => {
        const waiting = await queued("waiting", "2026-12-02T00:00:00Z");
        const other = await queued("other", "2026-12-01T00:00:00Z");
        await predict(other, { kind: "die_off_this_year", answer: false });
        await predict(waiting, GUESS);
        await database.sql`
        insert into predictions (queue_entry_id, world_id, year, kind, answer, resolved, correct)
        select id, world_id, ${YEAR - 1}, 'die_off_this_year', false, true, true
        from queue_entries where lineage_id = ${waiting.lineageId}
      `;
        // Half of a line of two: one place, past the one who joined a day earlier.
        await database.sql`
          update queue_entries set foresight = 0.5 where lineage_id = ${waiting.lineageId}
        `;

        const response = await app.inject({ url: "/api/me/queue", headers: as(waiting) });
        expect(response.statusCode).toBe(200);
        const body = response.json();
        expect(body.predictions).toEqual({
          // A share of the line, and what that share is worth against a line of two.
          foresight: 0.5,
          foresight_cap: RULESET_DEFAULTS.foresight.capPerLife,
          places_now: 1,
          worth: {
            die_off_this_year: RULESET_DEFAULTS.foresight.perYearPrediction,
            era_advance_within_10: RULESET_DEFAULTS.foresight.perTenYearPrediction,
          },
          window_years: RULESET_DEFAULTS.foresight.eraWindowYears,
          this_year: expect.objectContaining({ year: YEAR, answer: true, resolved: false }),
          past: [expect.objectContaining({ year: YEAR - 1, answer: false, correct: true })],
        });
        expect(body.queue.position).toBe(1);
        expect(
          (await app.inject({ url: "/api/me/queue", headers: as(other) })).json().queue.position,
        ).toBe(2);
      });
    });

    describe("GET /api/events", () => {
      interface Sent {
        event: string;
        data: Record<string, unknown>;
        id?: number;
      }
      /** Opens the stream and reads until `count` events have come, or time runs out. */
      async function listen(
        count: number,
        options: { who?: Player; lastEventId?: number; trigger?: () => Promise<void> | void } = {},
      ): Promise<{ events: Sent[]; firstAfterMs: number }> {
        if (!app.server.listening) await app.listen({ host: "127.0.0.1", port: 0 });
        const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
        const started = Date.now();
        const response = await fetch(`${base}/api/events`, {
          headers: {
            ...(options.who ? { cookie: options.who.cookie } : {}),
            ...(options.lastEventId ? { "last-event-id": String(options.lastEventId) } : {}),
          },
        });
        const reader = response.body!.getReader();
        const decoder = new TextDecoder();
        const events: Sent[] = [];
        let firstAfterMs = -1;
        let buffer = "";
        let triggered = false;
        const deadline = Date.now() + 5000;
        while (events.length < count && Date.now() < deadline) {
          const chunk = await Promise.race([
            reader.read(),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), deadline - Date.now())),
          ]);
          if (!chunk || chunk.done) break;
          buffer += decoder.decode(chunk.value, { stream: true });
          let end: number;
          while ((end = buffer.indexOf("\n\n")) !== -1) {
            const block = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            const event = /^event: (.*)$/m.exec(block)?.[1];
            const data = /^data: (.*)$/m.exec(block)?.[1];
            const id = /^id: (.*)$/m.exec(block)?.[1];
            if (!event || !data) continue;
            if (firstAfterMs < 0) firstAfterMs = Date.now() - started;
            events.push({ event, data: JSON.parse(data), ...(id ? { id: Number(id) } : {}) });
          }
          if (!triggered && events.length > 0 && options.trigger) {
            triggered = true;
            await options.trigger();
          }
        }
        await reader.cancel();
        return { events, firstAfterMs };
      }

      it("says hello first and at once, signed in or not", async () => {
        const out = await listen(1);
        expect(out.events).toEqual([
          { event: "hello", data: { server_now: clock.toISOString(), signed_in: false } },
        ]);
        expect(out.firstAfterMs).toBeLessThan(2000);
        const ash = await player("ash");
        const signedIn = await listen(1, { who: ash });
        expect(signedIn.events[0]!.data).toMatchObject({ signed_in: true });
      });

      it("sends one event for each chronicle entry of a resolved year, then the year itself", async () => {
        const ash = await player("ash", { gold: 777 });
        const first = await chronicleEntry(YEAR, "era_change", "era", { toName: "Agricultural" });
        const second = await chronicleEntry(
          YEAR,
          "death",
          "c1",
          { lineageName: "ash", cause: "sickness", age: 9, gold: 777, action_type: "explore" },
          [ash.lineageId],
        );
        await chronicleEntry(YEAR - 1, "discovery", "c2", {
          lineageName: "ash",
          found: "knowledge",
        });

        // The stream is read for five seconds at most, so getting all four is the time limit.
        const { events } = await listen(4, {
          trigger: () => announce({ worldId, year: YEAR, nextYear: YEAR + 1 }),
        });
        expect(events.map((event) => [event.event, event.id])).toEqual([
          ["hello", undefined],
          ["chronicle", first],
          ["chronicle", second],
          ["year-resolved", undefined],
        ]);
        expect(events[1]!.data).toMatchObject({ id: first, year: YEAR, kind: "era_change" });
        expect(events[2]!.data).toMatchObject({
          kind: "death",
          data: { lineageName: "ash", cause: "sickness", age: 9 },
          lineages: [{ id: ash.lineageId, linkable: true }],
        });
        const text = JSON.stringify(events);
        expect(text).not.toMatch(/action_type|dilemma|gold|amount|email|777|explore/);
      });

      it("tells a follower when a lineage they follow dies, and how each year leaves the living ones", async () => {
        const reader = await player("reader");
        const dying = await player("dying");
        const thriving = await player("thriving", { gold: 55 });
        const stranger = await player("stranger");
        for (const target of [dying, thriving]) {
          await app.inject({
            method: "POST",
            url: `/api/lineages/${target.lineageId}/follow`,
            headers: as(reader),
          });
        }
        await database.sql`
        update characters set died_year = ${YEAR}, cause_of_death = 'plague'
        where lineage_id = ${dying.lineageId}
      `;
        await chronicleEntry(
          YEAR,
          "death",
          "c1",
          { lineageName: "dying", cause: "plague", age: 9 },
          [dying.lineageId],
        );
        await chronicleEntry(
          YEAR,
          "death",
          "c2",
          { lineageName: "stranger", cause: "plague", age: 9 },
          [stranger.lineageId],
        );

        const { events } = await listen(6, {
          who: reader,
          trigger: () => announce({ worldId, year: YEAR, nextYear: YEAR + 1 }),
        });
        const followed = events.filter((event) => event.event === "followed");
        expect(followed.map((event) => event.data)).toEqual([
          {
            type: "death",
            lineage_id: dying.lineageId,
            name: "dying",
            cause: "plague",
            age: 9,
            year: YEAR,
          },
          {
            type: "record",
            lineage_id: thriving.lineageId,
            name: "thriving",
            year: YEAR,
            years: YEAR - 1,
            region_id: homelandId,
            region_name: "Homeland",
            skill: null,
            skill_level: null,
            lives: 0,
            longest_life: 0,
          },
        ]);
        expect(JSON.stringify(followed)).not.toMatch(/gold|55|action|dilemma|email/);

        // Someone who follows nobody gets the chronicle and nothing more.
        const { events: plain } = await listen(4, {
          who: stranger,
          trigger: () => announce({ worldId, year: YEAR, nextYear: YEAR + 1 }),
        });
        expect(plain.map((event) => event.event)).toEqual([
          "hello",
          "chronicle",
          "chronicle",
          "year-resolved",
        ]);
      });

      it("sends a returning reader what they missed, in order, two hundred at most", async () => {
        const ids: number[] = [];
        for (let i = 0; i < 205; i++) ids.push(await chronicleEntry(YEAR, "discovery", `c${i}`));

        const few = await listen(4, { lastEventId: ids[201]! });
        expect(few.events.map((event) => [event.event, event.id])).toEqual([
          ["hello", undefined],
          ["chronicle", ids[202]],
          ["chronicle", ids[203]],
          ["chronicle", ids[204]],
        ]);

        const many = await listen(201, { lastEventId: ids[0]! });
        const sent = many.events.slice(1).map((event) => event.id);
        expect(sent).toHaveLength(200);
        expect(sent).toEqual(ids.slice(1, 201));
        // Nothing more follows the two hundred.
        const all = await listen(203, { lastEventId: ids[0]! });
        expect(all.events).toHaveLength(201);
      }, 20000);
    });
  },
);
