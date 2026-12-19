import { AUTH, yearDeadline } from "@civ/config";
import { createSession, findOrCreateUser, seedCatalogues, seedSituations } from "@civ/db";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import { RULESET_DEFAULTS, STRANGERS_AT_THE_BORDER } from "@civ/rules";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../app";

// Runs against a private database on a local Postgres: CI's service or Docker Compose.
const databaseUrl = process.env.DATABASE_URL;
const YEAR = 10;

describe.skipIf(!isLocalDatabase(databaseUrl))(
  "situations, dilemmas and die-offs over the API",
  () => {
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

    async function player(name: string, skillId: string | null = null): Promise<Player> {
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
      const [character] = await database.sql`
      insert into characters (lineage_id, world_id, region_id, born_year, skill_id, skill_level)
      values (${lineage!.id}, ${worldId}, ${homelandId}, 1, ${skillId}, ${skillId ? 1 : 0})
      returning id
    `;
      return {
        cookie: `${AUTH.sessionCookie}=${token}`,
        characterId: Number(character!.id),
        lineageId: Number(lineage!.id),
      };
    }

    /** Puts a named card on a year, as if it had been drawn. */
    const deal = (year: number, key: string, split: object | null = null) =>
      database.sql`
      insert into world_situations (world_id, year, situation_id, dilemma_split)
      select ${worldId}, ${year}, id, ${split ? JSON.stringify(split) : null}::jsonb
      from situations where key = ${key}
    `;
    const get = (url: string, who?: Player) =>
      app.inject({ url, headers: who ? { cookie: who.cookie } : {} });
    const put = (who: Player, payload: object) =>
      app.inject({
        method: "PUT",
        url: "/api/me/action",
        headers: { cookie: who.cookie },
        payload,
      });
    const SPLIT = {
      counts: { a: 7, b: 3 },
      shares: { a: 0.7, b: 0.3 },
      carried: "a",
      commonGood: "a",
      commonGoodCarried: true,
    };

    beforeAll(async () => {
      database = await createTestDatabase(databaseUrl!, "api_situations");
    });
    afterAll(async () => {
      await database.destroy();
    });
    beforeEach(async () => {
      await database.truncateAll();
      await seedCatalogues(database.db);
      await seedSituations(database.db);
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
        // No situation stub: the turn reads the card the database holds, as deployed.
        turn: {
          rules: async () => ({ childhoodYears: 3, missedTurnMultiplier: 2 }),
          yearDeadline: deadline,
        },
      });
    });
    afterEach(async () => {
      await app.close();
    });

    describe("GET /api/world/situation", () => {
      it("shows a signed-out spectator the year's card", async () => {
        await deal(YEAR, "e3-harsh-winter");
        const response = await get("/api/world/situation");
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({
          world: { number: 3, current_year: YEAR },
          year: YEAR,
          kind: "condition",
          title: "Harsh winter",
          body: expect.stringContaining("Less food is grown"),
          effects: [
            "All food grown is down 20%.",
            "Resting protects more than usual in a die-off: risk down 30%.",
          ],
          effect: { food_mult: 0.8, work_mult: 1, explore_chance_mult: 1, rest_risk_mult: 0.7 },
          dilemma_split: null,
        });
      });

      it("gives a dilemma's two answers, and only a dilemma's", async () => {
        await deal(YEAR, STRANGERS_AT_THE_BORDER);
        const dilemma = (await get("/api/world/situation")).json();
        expect(dilemma).toMatchObject({
          kind: "dilemma",
          title: "Strangers at the border",
          answer_a: "Welcome them",
          answer_b: "Turn them away",
          effects: [],
          effect: null,
        });
        // Which answer is for the common good, and what each does, are not told beforehand.
        expect(JSON.stringify(dilemma)).not.toMatch(/commonGood|common_good|popCap|plague/);

        await database.sql`delete from world_situations`;
        await deal(YEAR, "e3-quiet-year");
        const quiet = (await get("/api/world/situation")).json();
        expect(quiet.kind).toBe("quiet");
        expect("answer_a" in quiet).toBe(false);
      });

      it("never returns the split before the year has resolved, even if a row held one", async () => {
        await deal(YEAR, STRANGERS_AT_THE_BORDER, SPLIT);
        const now = await get("/api/world/situation");
        expect(now.json().dilemma_split).toBeNull();
        expect(now.body).not.toContain("0.7");
      });

      it("returns the split for a year that has resolved", async () => {
        await deal(YEAR - 1, STRANGERS_AT_THE_BORDER, SPLIT);
        const past = (await get(`/api/world/situation?year=${YEAR - 1}`)).json();
        expect(past.year).toBe(YEAR - 1);
        expect(past.dilemma_split).toEqual({
          counts: { a: 7, b: 3 },
          shares: { a: 0.7, b: 0.3 },
          carried: "a",
          common_good: "a",
          common_good_carried: true,
          gold_paid: false,
        });
      });

      it("is a quiet year with nothing to show when no card was drawn", async () => {
        expect((await get("/api/world/situation")).json()).toMatchObject({
          year: YEAR,
          kind: "quiet",
          title: null,
          body: null,
          effects: [],
        });
      });

      it("has nothing to say about a year that has not begun", async () => {
        await deal(YEAR + 1, "e3-harsh-winter");
        const response = await get(`/api/world/situation?year=${YEAR + 1}`);
        expect(response.statusCode).toBe(404);
        expect(response.body).not.toContain("Harsh winter");
        expect((await get("/api/world/situation?year=abc")).statusCode).toBe(400);
      });
    });

    describe("answering a dilemma with the turn", () => {
      it("saves the answer with the action in a dilemma year, and refuses one in any other year", async () => {
        const ash = await player("Ash");
        await deal(YEAR, STRANGERS_AT_THE_BORDER);
        for (const answer of ["a", "b"] as const) {
          const saved = await put(ash, { action_type: "work", dilemma_answer: answer });
          expect(saved.statusCode).toBe(200);
          expect(saved.json().action.dilemma_answer).toBe(answer);
        }

        await database.sql`delete from world_situations`;
        await deal(YEAR, "e3-harsh-winter");
        const refused = await put(ash, { action_type: "work", dilemma_answer: "a" });
        expect(refused.statusCode).toBe(400);
        expect(refused.json().code).toBe("NO_DILEMMA");

        await database.sql`delete from world_situations`;
        expect((await put(ash, { action_type: "work", dilemma_answer: "a" })).statusCode).toBe(400);
        expect((await put(ash, { action_type: "work", dilemma_answer: "c" })).statusCode).toBe(400);
      });

      it("replaces an earlier answer, and keeps one row", async () => {
        const ash = await player("Ash");
        await deal(YEAR, STRANGERS_AT_THE_BORDER);
        await put(ash, { action_type: "work", dilemma_answer: "a" });
        await put(ash, { action_type: "explore", dilemma_answer: "b" });
        const rows = await database.sql`
        select action_type, dilemma_answer from actions where character_id = ${ash.characterId}
      `;
        expect(rows).toEqual([{ action_type: "explore", dilemma_answer: "b" }]);
      });

      it("shows the turn the card and its two answers, and the player's own answer back", async () => {
        const ash = await player("Ash");
        await deal(YEAR, STRANGERS_AT_THE_BORDER);
        await put(ash, { action_type: "work", dilemma_answer: "b" });
        const turn = (await get("/api/me/turn", ash)).json();
        expect(turn.situation).toEqual({
          id: expect.any(Number),
          kind: "dilemma",
          title: "Strangers at the border",
          description: expect.stringContaining("settle among us"),
          effects: [],
          options: { a: "Welcome them", b: "Turn them away" },
        });
        expect(turn.action.dilemma_answer).toBe("b");
      });

      it("shows a condition's effect text with no answers, and a quiet year with neither", async () => {
        const ash = await player("Ash");
        await deal(YEAR, "e3-caravans-from-the-east");
        const condition = (await get("/api/me/turn", ash)).json().situation;
        expect(condition).toMatchObject({
          kind: "condition",
          title: "Caravans from the east",
          effects: ["Work brings in more food: up 25%."],
          options: null,
        });
        await database.sql`delete from world_situations`;
        await deal(YEAR, "e3-market-day");
        expect((await get("/api/me/turn", ash)).json().situation).toMatchObject({
          kind: "quiet",
          title: "Market day",
          effects: [],
          options: null,
        });
      });

      it("never shows one player another's answer, anywhere", async () => {
        const ash = await player("Ash");
        const birch = await player("Birch");
        await deal(YEAR, STRANGERS_AT_THE_BORDER);
        await put(ash, { action_type: "work", dilemma_answer: "a" });

        for (const url of [
          "/api/me/turn",
          "/api/world/situation",
          "/api/world/dashboard",
          "/api/me/review",
          `/api/lineages/${ash.lineageId}`,
        ]) {
          const response = await get(url, birch);
          expect(response.body, url).not.toMatch(/dilemma_answer":"a"|your_answer":"a"/);
        }
        expect((await get("/api/me/turn", birch)).json().action).toBeNull();
        // And nothing public counts the answers while the year is open.
        const open =
          (await get("/api/world/situation")).body + (await get("/api/world/dashboard")).body;
        expect(open).not.toMatch(/"counts"|"shares"/);
      });

      it("heads the new year with how last year's dilemma came out", async () => {
        const ash = await player("Ash");
        await deal(YEAR - 1, STRANGERS_AT_THE_BORDER, SPLIT);
        const turn = (await get("/api/me/turn", ash)).json();
        expect(turn.last_dilemma).toEqual({
          year: YEAR - 1,
          title: "Strangers at the border",
          options: { a: "Welcome them", b: "Turn them away" },
          split: {
            counts: { a: 7, b: 3 },
            shares: { a: 0.7, b: 0.3 },
            carried: "a",
            common_good: "a",
            common_good_carried: true,
            gold_paid: false,
          },
        });
        await database.sql`delete from world_situations`;
        expect((await get("/api/me/turn", ash)).json().last_dilemma).toBeNull();
      });
    });

    describe("warnings of what is coming", () => {
      it("tells only a holder of the right skill, and only within the skill's reach", async () => {
        await database.sql`
        update worlds set warned_events = ${JSON.stringify([
          { year: YEAR + 3, type: "meteor_impact", tier: "major" },
          { year: YEAR + 2, type: "plague", tier: "minor" },
        ])}::jsonb
      `;
        const pilot = await player("Pilot", "spaceflight");
        const healer = await player("Healer", "genetic_engineering");
        const farmer = await player("Farmer", "farming");
        const nobody = await player("Nobody");
        const warnings = async (who: Player) => (await get("/api/me/turn", who)).json().warnings;

        expect(await warnings(pilot)).toEqual([
          { type: "meteor_impact", name: "Meteor impact", in_years: 3 },
        ]);
        expect(await warnings(healer)).toEqual([{ type: "plague", name: "Plague", in_years: 2 }]);
        expect(await warnings(farmer)).toEqual([]);
        expect(await warnings(nobody)).toEqual([]);

        // Nothing public mentions it.
        for (const url of ["/api/world/dashboard", "/api/world/situation", "/api/world/era"]) {
          expect((await get(url)).body, url).not.toMatch(/meteor|warned/i);
        }
      });
    });

    describe("GET /api/attrition/:id", () => {
      async function dieOff() {
        const ash = await player("Ash");
        const birch = await player("Birch");
        const factors = {
          triggers: [{ trigger: "density", imbalance: 1.2, expectedToll: 0.13 }],
          living: 2,
          deaths: 1,
          selections: [
            { characterId: ash.characterId, risk: 0.12, roll: 0.43, died: false },
            { characterId: birch.characterId, risk: 0.9, roll: 0.31, died: true },
          ],
        };
        const triggers = [
          {
            trigger: "density",
            active: true,
            fired: true,
            level: "high",
            imbalance: 1.2,
            chance: 0.29,
            reason: "Homeland crowded, crowding risk high",
          },
          {
            trigger: "low_stability",
            active: true,
            fired: false,
            level: "elevated",
            imbalance: 0.3,
            chance: 0.12,
            reason: "Stability low",
          },
        ];
        const [event] = await database.sql`
        insert into attrition_events (world_id, year, triggers, expected_toll, luck, final_toll, factors)
        values (${worldId}, ${YEAR - 1}, ${JSON.stringify(triggers)}::jsonb, 0.13, 1.1, 0.143,
          ${JSON.stringify(factors)}::jsonb)
        returning id
      `;
        return { id: Number(event!.id), ash, birch };
      }

      it("publishes the trigger names, expected toll, luck, final toll and each factor's weight, to anyone", async () => {
        const { id } = await dieOff();
        const response = await get(`/api/attrition/${id}`);
        expect(response.statusCode).toBe(200);
        const body = response.json();
        expect(body).toMatchObject({
          id,
          world: { number: 3 },
          year: YEAR - 1,
          expected_toll: 0.13,
          luck: 1.1,
          relief: 1,
          final_toll: 0.143,
          living: 2,
          deaths: 1,
        });
        expect(body.triggers).toHaveLength(5);
        expect(body.triggers.find((t: { trigger: string }) => t.trigger === "density")).toEqual({
          trigger: "density",
          name: "Crowding and disease",
          active: true,
          fired: true,
          level: "high",
          level_label: "High",
          reason: "Homeland crowded, crowding risk high",
          expected_toll: 0.13,
          note: null,
        });
        expect(
          body.triggers.find((t: { trigger: string }) => t.trigger === "low_stability"),
        ).toMatchObject({
          active: true,
          fired: false,
          level_label: "Raised",
          expected_toll: null,
        });
        expect(body.weights.map((weight: { factor: string }) => weight.factor)).toEqual([
          "rest",
          "explore",
          "missed_turn",
          "resilience",
          "level",
          "relevance",
          "cap",
          "floor",
        ]);
        expect(body.weights[0]).toEqual({
          factor: "rest",
          label: "Resting that year",
          value: RULESET_DEFAULTS.risk.restRiskModifier,
          unit: "times",
        });
        expect(body.chances).toEqual({ average: 0.51, highest: 0.9, lowest: 0.12, at_cap: 1 });
      });

      it("contains no character, no individual roll, no chance of firing, no gold and no action", async () => {
        const { id } = await dieOff();
        const body = (await get(`/api/attrition/${id}`)).body;
        for (const hidden of [
          "characterId",
          "character_id",
          "selections",
          "roll",
          "0.43",
          "0.31",
          "gold",
          "action",
          '"chance"',
          "imbalance",
          "lineage",
        ]) {
          expect(body, hidden).not.toContain(hidden);
        }
        // No list of people at all: nothing in it is per person.
        expect(Object.keys(JSON.parse(body)).sort()).toEqual([
          "chances",
          "deaths",
          "expected_toll",
          "final_toll",
          "id",
          "living",
          "luck",
          "relief",
          "triggers",
          "weights",
          "world",
          "year",
        ]);
      });

      it("answers 404 for a die-off that does not exist, and for an id that is not a number", async () => {
        expect((await get("/api/attrition/999999")).statusCode).toBe(404);
        expect((await get("/api/attrition/abc")).statusCode).toBe(404);
      });

      it("shows each player their own survival score against the cut-off in the review, and nobody else's", async () => {
        const { id, ash, birch } = await dieOff();
        await database.sql`
        update characters set died_year = ${YEAR - 1}, cause_of_death = 'attrition' where id = ${birch.characterId}
      `;
        const mine = (await get("/api/me/review", ash)).json();
        expect(mine.die_off).toEqual({
          id,
          you: { survival_score: 43, cut_off: 12, survived: true },
        });
        const theirs = (await get("/api/me/review", birch)).json();
        expect(theirs.die_off).toEqual({
          id,
          you: { survival_score: 31, cut_off: 90, survived: false },
        });
        expect(JSON.stringify(mine)).not.toContain("0.31");
      });
    });

    describe("the review of a dilemma year", () => {
      it("shows the player's own answer, the published split in shares, and which side carried", async () => {
        const ash = await player("Ash");
        await deal(YEAR - 1, STRANGERS_AT_THE_BORDER, SPLIT);
        await database.sql`
        insert into actions (character_id, year, action_type, dilemma_answer)
        values (${ash.characterId}, ${YEAR - 1}, 'work', 'b')
      `;
        const review = (await get("/api/me/review", ash)).json();
        expect(review.situation).toEqual({
          kind: "dilemma",
          title: "Strangers at the border",
          body: expect.any(String),
          effects: [],
          dilemma: {
            options: { a: "Welcome them", b: "Turn them away" },
            your_answer: "b",
            split: {
              counts: { a: 7, b: 3 },
              shares: { a: 0.7, b: 0.3 },
              carried: "a",
              common_good: "a",
              common_good_carried: true,
              gold_paid: false,
            },
          },
        });
        expect(review.die_off).toBeNull();
      });

      it("shows a condition year its card and what it changed", async () => {
        const ash = await player("Ash");
        await deal(YEAR - 1, "e3-tin-runs-short");
        expect((await get("/api/me/review", ash)).json().situation).toMatchObject({
          kind: "condition",
          title: "Tin runs short",
          effects: [
            "Work brings in less food: down 20%.",
            "Exploring is 50% more likely to find something.",
          ],
          dilemma: null,
        });
      });
    });

    describe("the dashboard's risk panel", () => {
      it("gives one level for each of the five triggers, in words, with no date, countdown or chance", async () => {
        await database.sql`
        update year_results set summary = ${JSON.stringify({
          attrition: {
            risks: [
              {
                trigger: "density",
                level: "severe",
                reason: "Homeland at 310% of what its land can hold, crowding risk severe",
              },
              {
                trigger: "low_stability",
                level: "elevated",
                reason: "Stability at 41 of 100, unrest risk elevated",
              },
            ],
            levels: {
              era_transition: "low",
              skill_out_of_band: "low",
              food_shortage_or_surplus: "low",
              density: "severe",
              low_stability: "elevated",
            },
          },
        })}::jsonb
      `;
        await database.sql`update worlds set last_cataclysm_year = ${YEAR - 4}`;
        const body = (await get("/api/world/dashboard")).json();
        expect(body.risk_levels.map((risk: { label: string }) => risk.label)).toEqual([
          "Low",
          "Low",
          "Low",
          "Severe",
          "Raised",
        ]);
        expect(body.risk_scale.map((step: { label: string }) => step.label)).toEqual([
          "Low",
          "Raised",
          "High",
          "Severe",
        ]);
        expect(body.years_since_cataclysm).toBe(4);
        const panel = JSON.stringify(body.risk_levels);
        expect(panel).not.toMatch(
          /\d{4}-\d{2}-\d{2}|countdown|chance|probab|in \d+ years|next die-off/i,
        );
        // No field anywhere in the payload is a date, but for when the server answered and the deadline.
        const dates = JSON.stringify({
          ...body,
          server_now: null,
          deadline_at: null,
          last_year: null,
        }).match(/\d{4}-\d{2}-\d{2}T/g);
        expect(dates).toBeNull();
      });

      it("says which windfalls are still running", async () => {
        await database.sql`
        insert into world_modifiers (world_id, year, source, type, ends_year, "values")
        values (${worldId}, ${YEAR - 2}, 'windfall', 'golden_age', ${YEAR + 2}, '{"knowledge":2,"workGold":1}'::jsonb),
               (${worldId}, ${YEAR - 5}, 'windfall', 'baby_boom', ${YEAR - 2}, '{"births":2}'::jsonb),
               (${worldId}, ${YEAR - 1}, 'dilemma', 'e3-strangers-at-the-border', ${YEAR + 4}, '{"populationCap":1.1}'::jsonb)
      `;
        const body = (await get("/api/world/dashboard")).json();
        expect(body.windfalls).toEqual([{ type: "golden_age", name: "Golden age", years_left: 3 }]);
        // The strangers welcomed last year have raised the cap: 1,000 for the era, a tenth more.
        expect(body.population.cap).toBe(1100);
      });
    });
  },
);
