import { yearDeadline } from "@civ/config";
import { clearRulesetCache, getActiveRuleset, publishRuleset } from "@civ/db";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import { RULESET_DEFAULTS, type Ruleset, killCharacters } from "@civ/rules";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../app";
import { type FixturePlayer, createFixtures } from "../testing/fixtures";

// Runs against a private database on a local Postgres: CI's service or Docker Compose.
const databaseUrl = process.env.DATABASE_URL;

/** No die-offs, sickness or cataclysms: a resolved year goes exactly as the test set it up. */
const NO_TRIGGER = { baseChance: 0, growth: 0, maxChance: 0 };
const QUIET: Ruleset = {
  ...RULESET_DEFAULTS,
  risk: { ...RULESET_DEFAULTS.risk, sicknessBaseChance: 0 },
  cataclysm: { ...RULESET_DEFAULTS.cataclysm, dailyChance: 0 },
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

describe.skipIf(!isLocalDatabase(databaseUrl))("gold and skills, through the API", () => {
  let database: TestDatabase;
  let app: FastifyInstance;
  let fixtures: ReturnType<typeof createFixtures>;
  const clock = new Date("2026-12-09T15:00:00Z");

  const get = (url: string, who?: FixturePlayer) =>
    app.inject({ url, headers: who ? { cookie: who.cookie } : {} });
  const send = (method: "POST" | "PUT", url: string, who: FixturePlayer | null, payload: object) =>
    app.inject({ method, url, headers: who ? { cookie: who.cookie } : {}, payload });
  const learn = (who: FixturePlayer | null, skillId: string, mode: "learn" | "upgrade" = "learn") =>
    send("POST", "/api/me/skill", who, { skillId, mode });

  async function start(era: number, year = 20) {
    await database.truncateAll();
    clearRulesetCache();
    await publishRuleset(database.db, QUIET, { notes: "test" });
    fixtures = createFixtures(database, { now: () => clock });
    await fixtures.world({ era, year });
    // The year began just after the last midnight; its deadline is the next one.
    await database.sql`
      insert into year_results (world_id, year, resolved_at)
      values (${fixtures.worldId}, ${year - 1}, '2026-12-09T00:00:30Z')
    `;
  }

  beforeAll(async () => {
    database = await createTestDatabase(databaseUrl!, "api_gold_skills", { connections: 4 });
  });
  afterAll(async () => {
    await database.destroy();
  });
  beforeEach(() => {
    const ruleset = () => getActiveRuleset(database.db).then((active) => active.ruleset);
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
      },
      world: {
        ruleset,
        yearDeadline: (started) =>
          yearDeadline(started, { appEnv: "production", yearIntervalMinutes: null }),
      },
    });
  });
  afterEach(async () => {
    await app.close();
  });

  describe("GET /api/skills", () => {
    it("returns the whole catalogue to anyone, with nothing about any player", async () => {
      await start(1);
      const rich = await fixtures.player("Ash", { gold: 77, skill: "farming" });
      const response = await get("/api/skills");
      expect(response.statusCode).toBe(200);
      expect(response.headers["cache-control"]).toBe("public, max-age=60");
      const { skills } = response.json();
      expect(skills).toHaveLength(54);
      expect(skills.find((skill: { id: string }) => skill.id === "farming")).toEqual({
        id: "farming",
        // The next era's gateway skill works from the era before.
        active: true,
        name: "Farming",
        era: 2,
        role: "producer",
        cost: 0,
        upgrade_costs: [15, 40],
        output: { food: 2, labour: 1, discovery: 1, per_level: 0.15 },
        resilience: { base: 0.4, per_level: 0.3 },
        risk_tags: ["famine", "drought"],
        safe_band_min: 0.2,
        safe_band_max: 0.6,
        is_gateway: true,
        is_starting: false,
      });
      // In the Stone Age only its own skills and the next era's gateway do anything.
      const active = skills
        .filter((skill: { active: boolean }) => skill.active)
        .map((skill: { id: string }) => skill.id);
      expect(active).toEqual(
        skills
          .filter((skill: { era: number; id: string }) => skill.era === 1 || skill.id === "farming")
          .map((skill: { id: string }) => skill.id),
      );
      // The same for a signed-in player: the catalogue never changes with who asks.
      expect((await get("/api/skills", rich)).json()).toEqual(response.json());
      expect(response.body).not.toMatch(/gold|lineage|character/i);
    });
  });

  describe("POST /api/me/skill", () => {
    it("refuses a character aged 0, 1 and 2, and allows one aged 3", async () => {
      await start(1);
      for (const age of [0, 1, 2]) {
        const child = await fixtures.player(`Child${age}`, { age });
        const response = await learn(child, "farming");
        expect(response.statusCode).toBe(422);
        expect(response.json().code).toBe("CHILDHOOD");
        // The Learn action through the turn route gives the same answer.
        const viaAction = await send("PUT", "/api/me/action", child, {
          action_type: "learn",
          target_skill_id: "farming",
          learn_mode: "learn",
        });
        expect(viaAction.json().code).toBe("CHILDHOOD");
      }
      const grown = await fixtures.player("Grown", { age: 3 });
      const response = await learn(grown, "farming");
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        action: { action_type: "learn", target_skill_id: "farming", learn_mode: "learn" },
        pending_learn: { skill_id: "farming", mode: "learn" },
      });
    });

    it("born in year 10: refused in year 12, allowed in year 13", async () => {
      await start(1, 12);
      const ash = await fixtures.player("Ash", { age: 2 });
      expect((await fixtures.character(ash.characterId)).born_year).toBe(10);
      expect((await learn(ash, "farming")).json().code).toBe("CHILDHOOD");
      await fixtures.workers(5);
      await fixtures.resolveYear();
      expect(fixtures.year).toBe(13);
      expect((await learn(ash, "farming")).statusCode).toBe(200);
    });

    it("teaches free Farming in the Stone Age to a character with no gold", async () => {
      await start(1);
      const ash = await fixtures.player("Ash");
      await fixtures.workers(5);
      expect((await learn(ash, "farming")).statusCode).toBe(200);
      // Nothing changes until the year resolves.
      expect(await fixtures.character(ash.characterId)).toMatchObject({ skill_id: null, gold: 0 });
      await fixtures.resolveYear();
      expect(await fixtures.character(ash.characterId)).toMatchObject({
        skill_id: "farming",
        skill_level: 1,
        gold: 0,
      });
      expect(await fixtures.ledger(ash.characterId)).toEqual([]);
    });

    it("fails with 4 gold, and with 5 succeeds and leaves 0", async () => {
      await start(2);
      const poor = await fixtures.player("Poor", { gold: 4 });
      const response = await learn(poor, "herding");
      expect(response.statusCode).toBe(422);
      expect(response.json()).toEqual({
        code: "INSUFFICIENT_GOLD",
        message: "You need 1 more gold",
      });

      const able = await fixtures.player("Able", { gold: 5 });
      expect((await learn(able, "herding")).statusCode).toBe(200);
      // Rest for the year would earn nothing; Learn earns the year's 1 gold after the 5 is spent.
      await fixtures.workers(5);
      const after = await fixtures.resolveYear();
      const mine = after.goldEntries!.filter((entry) => entry.characterId === able.characterId);
      expect(mine).toContainEqual({
        characterId: able.characterId,
        amount: -5,
        reason: "learn_spend",
      });
      // 5 - 5 = 0, and then the 1 gold every survivor of the year is paid.
      expect(await fixtures.character(able.characterId)).toMatchObject({
        skill_id: "herding",
        skill_level: 1,
        gold: 1,
      });
      expect(await fixtures.ledger(able.characterId)).toEqual([
        { year: 1, reason: "daily", amount: 5 },
        { year: 20, reason: "learn_spend", amount: -5 },
        { year: 20, reason: "daily", amount: 1 },
      ]);
      expect(await fixtures.character(poor.characterId)).toMatchObject({ skill_id: null });
    });

    it("upgrades for 15, then 40, and refuses a third upgrade", async () => {
      await start(2);
      const one = await fixtures.player("One", { gold: 14, skill: "farming", level: 1 });
      expect((await learn(one, "farming", "upgrade")).json()).toMatchObject({
        code: "INSUFFICIENT_GOLD",
      });
      await database.sql`update characters set gold = 15 where id = ${one.characterId}`;
      expect((await learn(one, "farming", "upgrade")).statusCode).toBe(200);

      const two = await fixtures.player("Two", { gold: 39, skill: "farming", level: 2 });
      expect((await learn(two, "farming", "upgrade")).json()).toMatchObject({
        code: "INSUFFICIENT_GOLD",
        message: "You need 1 more gold",
      });
      await database.sql`update characters set gold = 40 where id = ${two.characterId}`;
      expect((await learn(two, "farming", "upgrade")).statusCode).toBe(200);

      const three = await fixtures.player("Three", { gold: 500, skill: "farming", level: 3 });
      const refused = await learn(three, "farming", "upgrade");
      expect(refused.statusCode).toBe(422);
      expect(refused.json().code).toBe("MAX_LEVEL");

      await fixtures.workers(5);
      await fixtures.resolveYear();
      expect(await fixtures.character(one.characterId)).toMatchObject({ skill_level: 2, gold: 1 });
      expect(await fixtures.character(two.characterId)).toMatchObject({ skill_level: 3, gold: 1 });
      expect(await fixtures.character(three.characterId)).toMatchObject({ skill_level: 3 });
    });

    it("replaces the old skill: one skill, level 1, gold down by the cost", async () => {
      await start(2);
      const ash = await fixtures.player("Ash", { gold: 8, skill: "farming", level: 3 });
      expect((await learn(ash, "herding")).statusCode).toBe(200);
      await fixtures.workers(5);
      await fixtures.resolveYear();
      expect(await fixtures.character(ash.characterId)).toMatchObject({
        skill_id: "herding",
        skill_level: 1,
        gold: 4,
      });
    });

    it("rejects a later era's skill, a lost era's skill and one that does not exist", async () => {
      await start(2);
      const rich = await fixtures.player("Rich", { gold: 100 });
      for (const skillId of ["warfare", "trade", "hunting_gathering", "alchemy"]) {
        const response = await learn(rich, skillId);
        expect(response.statusCode).toBe(422);
        expect(response.json().code).toBe("SKILL_NOT_AVAILABLE");
      }
      // The next era's gateway can be learned: that is how the era is reached.
      expect((await learn(rich, "metalworking")).statusCode).toBe(200);
    });

    it("answers NOT_LIVING to the dead and the queued, and changes no gold", async () => {
      await start(2);
      const dead = await fixtures.player("Dead", { state: "dead" });
      const queued = await fixtures.player("Queued", { state: "queued" });
      const unnamed = await fixtures.player("Unnamed", null);
      for (const who of [dead, queued, unnamed]) {
        const response = await learn(who, "herding");
        expect(response.statusCode).toBe(409);
        expect(response.json().code).toBe("NOT_LIVING");
      }
      expect(await database.sql`select id from gold_entries`).toHaveLength(0);
      expect(await database.sql`select id from actions`).toHaveLength(0);
      expect((await learn(null, "herding")).statusCode).toBe(401);
    });

    it("charges once for a double press, and nothing if the player changes their mind", async () => {
      await start(2);
      const twice = await fixtures.player("Twice", { gold: 10 });
      const [first, second] = await Promise.all([learn(twice, "herding"), learn(twice, "herding")]);
      expect([first.statusCode, second.statusCode]).toEqual([200, 200]);
      expect(await database.sql`select id from actions`).toHaveLength(1);

      const fickle = await fixtures.player("Fickle", { gold: 10 });
      expect((await learn(fickle, "herding")).statusCode).toBe(200);
      expect(
        (await send("PUT", "/api/me/action", fickle, { action_type: "work" })).statusCode,
      ).toBe(200);
      await fixtures.workers(5);
      await fixtures.resolveYear();
      // Twice: 10 - 5 + 1. Fickle: kept all 10, earned 1, learned nothing.
      expect(await fixtures.character(twice.characterId)).toMatchObject({
        gold: 6,
        skill_id: "herding",
      });
      expect(await fixtures.character(fickle.characterId)).toMatchObject({
        gold: 11,
        skill_id: null,
      });
    });

    it("needs a skill for a Learn action, and takes a skill for nothing else", async () => {
      await start(2);
      const ash = await fixtures.player("Ash", { gold: 10 });
      expect((await send("PUT", "/api/me/action", ash, { action_type: "learn" })).json().code).toBe(
        "LEARN_NEEDS_SKILL",
      );
      expect(
        (
          await send("PUT", "/api/me/action", ash, {
            action_type: "work",
            target_skill_id: "herding",
            learn_mode: "learn",
          })
        ).json().code,
      ).toBe("UNEXPECTED_TARGET_SKILL");
      expect((await send("POST", "/api/me/skill", ash, { skillId: "herding" })).statusCode).toBe(
        400,
      );
    });
  });

  describe("GET /api/me/turn: what can be learned", () => {
    it("disables everything for a child, with the years left counting down from 3", async () => {
      await start(1);
      for (const [age, left] of [
        [0, "3 years"],
        [1, "2 years"],
        [2, "1 year"],
      ] as const) {
        const child = await fixtures.player(`Child${age}`, { age });
        const options = (await get("/api/me/turn", child)).json().learn_options;
        expect(options).toEqual([
          {
            skill_id: "farming",
            mode: "learn",
            cost: 0,
            level: null,
            enabled: false,
            code: "CHILDHOOD",
            reason: `Too young to learn: ${left} left`,
          },
        ]);
      }
      const grown = await fixtures.player("Grown", { age: 3 });
      expect((await get("/api/me/turn", grown)).json().learn_options[0]).toMatchObject({
        enabled: true,
        cost: 0,
        level: 1,
        reason: null,
      });
    });

    it("shows the shortfall with 4 gold, enables at 5, and offers the held skill as an upgrade", async () => {
      await start(2);
      const ash = await fixtures.player("Ash", { gold: 4, skill: "farming", level: 2 });
      const option = async (id: string) =>
        (await get("/api/me/turn", ash))
          .json()
          .learn_options.find((entry: { skill_id: string }) => entry.skill_id === id);
      expect(await option("herding")).toMatchObject({
        mode: "learn",
        cost: 5,
        enabled: false,
        code: "INSUFFICIENT_GOLD",
        reason: "You need 1 more gold",
      });
      expect(await option("farming")).toMatchObject({
        mode: "upgrade",
        cost: 40,
        enabled: false,
        reason: "You need 36 more gold",
      });
      await database.sql`update characters set gold = 5 where id = ${ash.characterId}`;
      expect(await option("herding")).toMatchObject({ enabled: true, cost: 5, level: 1 });
      const turn = (await get("/api/me/turn", ash)).json();
      expect(turn.character.skill).toEqual({
        id: "farming",
        name: "Farming",
        role: "producer",
        level: 2,
      });
      // Only what this era offers: its own skills, earlier ones, and the next gateway.
      expect(turn.learn_options.map((entry: { skill_id: string }) => entry.skill_id)).toEqual([
        "farming",
        "herding",
        "pottery_storage",
        "metalworking",
      ]);
    });
  });

  describe("death", () => {
    it("takes the gold and the skill, leaves no credit, and the next life starts with nothing", async () => {
      await start(2);
      const ash = await fixtures.player("Ash", { gold: 30, skill: "farming", level: 2 });
      await fixtures.workers(5);
      await fixtures.resolveYear([
        {
          step: "attrition",
          handler: {
            name: "test-kill",
            run: (state) => killCharacters(state, [ash.characterId], "attrition"),
          },
        },
      ]);
      expect(await fixtures.character(ash.characterId)).toMatchObject({
        gold: 0,
        skill_id: null,
        skill_level: 0,
        died_year: 20,
      });
      const entries = await fixtures.ledger(ash.characterId);
      expect(entries.at(-1)).toEqual({ year: 20, reason: "destroyed", amount: -30 });
      expect(entries.reduce((total, entry) => total + entry.amount, 0)).toBe(0);

      // Reborn: a new character of the same lineage, with nothing, who can still work.
      await database.sql`delete from queue_entries where lineage_id = ${ash.lineageId}`;
      await database.sql`
        insert into characters (lineage_id, world_id, region_id, born_year)
        select ${ash.lineageId}, world_id, region_id, 20 from characters where id = ${ash.characterId}
      `;
      const turn = (await get("/api/me/turn", ash)).json();
      expect(turn.character).toMatchObject({ gold: 0, skill: null, age: 1 });
      expect((await send("PUT", "/api/me/action", ash, { action_type: "work" })).statusCode).toBe(
        200,
      );
      // The private review of the year they died shows the gold lost.
      const review = (await get("/api/me/review?year=20", ash)).json();
      expect(review.you).toMatchObject({
        outcome: "died",
        gold_earned: 0,
        gold: [{ reason: "destroyed", amount: -30 }],
      });
    });
  });

  describe("gold cannot be given to anyone", () => {
    it("has no route that moves gold between characters, whatever is sent to it", async () => {
      await start(2);
      const giver = await fixtures.player("Giver", { gold: 50 });
      const taker = await fixtures.player("Taker", { gold: 3 });
      const routes = [
        ...app.printRoutes({ commonPrefix: false }).matchAll(/(\/[^\s(]*) \(([A-Z, ]+)\)/g),
      ].flatMap(([, path, methods]) =>
        methods!.split(", ").map((method) => ({ path: path!, method })),
      );
      expect(routes.length).toBeGreaterThan(15);
      // No route is named for giving.
      for (const route of routes) {
        expect(route.path).not.toMatch(/gift|transfer|give|send|trade|pay/i);
      }

      const offer = {
        recipient_character_id: taker.characterId,
        to_character_id: taker.characterId,
        character_id: taker.characterId,
        lineage_id: taker.lineageId,
        amount: 25,
        gold: 25,
      };
      for (const route of routes) {
        // Signing out would only end the test's own session.
        if (route.method === "GET" || route.method === "HEAD" || route.path.includes("/auth/")) {
          continue;
        }
        const path = route.path.replace(/:[a-z_]+/gi, String(taker.characterId));
        const response = await app.inject({
          method: route.method as "POST",
          url: path,
          headers: { cookie: giver.cookie },
          payload: offer,
        });
        expect(response.statusCode).toBeLessThan(500);
      }
      // A well-formed request cannot carry a recipient either.
      expect(
        (
          await send("POST", "/api/me/skill", giver, {
            skillId: "herding",
            mode: "learn",
            character_id: taker.characterId,
          })
        ).statusCode,
      ).toBe(400);

      expect((await fixtures.character(giver.characterId)).gold).toBe(50);
      expect((await fixtures.character(taker.characterId)).gold).toBe(3);
      expect(await database.sql`select id from gold_entries`).toHaveLength(2);
    });

    it("keeps gold out of every public response", async () => {
      await start(2);
      const ash = await fixtures.player("Ash", { gold: 4242, skill: "farming" });
      await fixtures.workers(5);
      await fixtures.resolveYear();
      for (const url of ["/api/skills", "/api/world/adoption", "/api/world/dashboard"]) {
        const response = await get(url);
        expect(response.statusCode).toBe(200);
        expect(response.body).not.toContain("4242");
        expect(response.body).not.toContain("4243");
      }
      // Only its owner's own routes return it.
      expect((await get("/api/me/turn", ash)).json().character.gold).toBe(4243);
    });
  });

  describe("GET /api/me/goals", () => {
    it("returns the caller's three goals with progress, and nobody else's", async () => {
      await start(2);
      const ash = await fixtures.player("Ash", {
        goals: [
          { id: "survive_ten_years", progress: 4 },
          { id: "make_discovery" },
          { id: "live_through_die_off", progress: 1, completedYear: 12 },
        ],
      });
      const birch = await fixtures.player("Birch", { goals: [{ id: "agri_three_discoveries" }] });
      const response = await get("/api/me/goals", ash);
      expect(response.statusCode).toBe(200);
      expect(response.json().goals).toEqual([
        {
          id: "survive_ten_years",
          description: "Survive ten years",
          type: "survive_years",
          progress: 4,
          target: 10,
          completed: false,
          completed_year: null,
        },
        expect.objectContaining({ id: "make_discovery", progress: 0, target: 1 }),
        expect.objectContaining({
          id: "live_through_die_off",
          completed: true,
          completed_year: 12,
        }),
      ]);
      expect(response.body).not.toContain("agri_three_discoveries");
      expect((await get("/api/me/goals", birch)).json().goals).toHaveLength(1);
      // The turn screen carries the same three.
      expect((await get("/api/me/turn", ash)).json().goals).toEqual(response.json().goals);
    });

    it("returns 401 when signed out, and an empty list to the dead and the queued", async () => {
      await start(2);
      expect((await get("/api/me/goals")).statusCode).toBe(401);
      const queued = await fixtures.player("Queued", { state: "queued" });
      const dead = await fixtures.player("Dead", {
        state: "dead",
        goals: [{ id: "make_discovery" }],
      });
      expect((await get("/api/me/goals", queued)).json()).toEqual({ goals: [] });
      expect((await get("/api/me/goals", dead)).json()).toEqual({ goals: [] });
    });

    it("shows progress in the year in review after a year resolves", async () => {
      await start(2);
      const ash = await fixtures.player("Ash", {
        goals: [{ id: "survive_ten_years", progress: 9 }],
      });
      await fixtures.workers(5);
      await fixtures.resolveYear();
      const review = (await get("/api/me/review", ash)).json();
      expect(review.you.goals).toEqual([
        expect.objectContaining({
          id: "survive_ten_years",
          progress: 10,
          target: 10,
          completed: true,
          completed_this_year: true,
        }),
      ]);
      expect(review.you.gold).toEqual([
        { reason: "daily", amount: 1 },
        { reason: "goal", amount: 5 },
      ]);
      expect(review.you.gold_earned).toBe(6);
    });
  });

  describe("GET /api/me/lineage", () => {
    it("returns the record, the titles and the current life, and 401 when signed out", async () => {
      await start(2);
      expect((await get("/api/me/lineage")).statusCode).toBe(401);
      const ash = await fixtures.player("Ash", { age: 7, gold: 12, skill: "farming", level: 2 });
      await database.sql`
        update lineages set lives = 4, longest_life = 37, eras_witnessed = 1, die_offs_survived = 3,
          goals_completed = 2, discoveries = 1, projects_contributed = 0
        where id = ${ash.lineageId}
      `;
      await database.sql`
        insert into lineage_titles (lineage_id, title, earned_year)
        values (${ash.lineageId}, 'Elder', 9), (${ash.lineageId}, 'Survivor', 14)
      `;
      const other = await fixtures.player("Birch", { age: 19 });
      await database.sql`update lineages set longest_life = 80 where id = ${other.lineageId}`;

      const response = await get("/api/me/lineage", ash);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        card: {
          name: "Ash",
          record: {
            lives: 4,
            longest_life: 37,
            eras_witnessed: 1,
            die_offs_survived: 3,
            goals_completed: 2,
            discoveries: 1,
            projects_contributed: 0,
          },
          titles: [
            { title: "Elder", earned_year: 9 },
            { title: "Survivor", earned_year: 14 },
          ],
          character: {
            region: "Homeland",
            skill: { name: "Farming", role: "producer" },
            skill_level: 2,
            born_year: 13,
            years_lived: 7,
          },
        },
        private: { gold: 12 },
        records: { longest_life_ever: { name: "Birch", years: 80 } },
      });
      // The public card is fed nothing private, whatever the owner holds.
      const card = JSON.stringify(response.json().card);
      expect(card).not.toMatch(/gold|action|dilemma/);
    });

    it("keeps the name and the record across death and a new world, and not the gold or skill", async () => {
      await start(2);
      const ash = await fixtures.player("Ash", { gold: 20, skill: "farming", level: 3, age: 10 });
      await database.sql`update lineages set die_offs_survived = 4 where id = ${ash.lineageId}`;
      // The year kills everyone: the world ends and a new one begins.
      await fixtures.resolveYear([
        {
          step: "attrition",
          handler: {
            name: "test-extinction",
            run: (state) =>
              killCharacters(
                state,
                state.characters.map((character) => character.id),
                "meteor_impact",
              ),
          },
        },
      ]);
      const worlds = await database.sql`select number, status from worlds order by number`;
      expect(worlds.map((world) => world.status)).toEqual(["ended", "active"]);
      const profile = (await get("/api/me/lineage", ash)).json();
      expect(profile.card.name).toBe("Ash");
      expect(profile.card.record).toMatchObject({
        lives: 1,
        longest_life: 10,
        die_offs_survived: 4,
      });
      expect(profile.card.character).toBeNull();
      expect(profile.private.gold).toBeNull();
    });
  });

  describe("GET /api/me/whereabouts", () => {
    it("says which lineage is the caller's and the region it lives in, and 401 when signed out", async () => {
      await start(2);
      expect((await get("/api/me/whereabouts")).statusCode).toBe(401);
      const ash = await fixtures.player("Ash", { age: 7 });
      await fixtures.player("Birch", { age: 19 });
      const [homeland] = await database.sql`
        select region_id from characters where lineage_id = ${ash.lineageId} and died_year is null
      `;
      const response = await get("/api/me/whereabouts", ash);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        lineage_id: ash.lineageId,
        name: "Ash",
        region_id: Number(homeland!.region_id),
      });
    });

    it("gives no region once the character has died", async () => {
      await start(2);
      const ash = await fixtures.player("Ash", { age: 10 });
      await database.sql`
        update characters set died_year = born_year + 1, cause_of_death = 'old_age'
        where lineage_id = ${ash.lineageId}
      `;
      expect((await get("/api/me/whereabouts", ash)).json()).toEqual({
        lineage_id: ash.lineageId,
        name: "Ash",
        region_id: null,
      });
    });
  });

  describe("GET /api/world/adoption", () => {
    const farmers = async (count: number, of: number) => {
      await database.sql`
        with new_users as (
          insert into users (email)
          select 'crowd' || n || '@example.com' from generate_series(1, ${of}) as n returning id
        ), new_lineages as (
          insert into lineages (user_id, name) select id, 'Crowd ' || id from new_users returning id
        ), numbered as (
          select id, row_number() over (order by id) as n from new_lineages
        )
        insert into characters (lineage_id, world_id, region_id, born_year, skill_id, skill_level)
        select id, ${fixtures.worldId}, (select id from regions limit 1), 1,
               case when n <= ${count} then 'farming' end, case when n <= ${count} then 1 else 0 end
        from numbered
      `;
    };
    const farming = async () =>
      (await get("/api/world/adoption"))
        .json()
        .skills.find((skill: { skill_id: string }) => skill.skill_id === "farming");

    it("reads 68 farmers of 100 as above the band, elevated, for a signed-out visitor", async () => {
      await start(2);
      await farmers(68, 100);
      await fixtures.resolveYear();
      expect(await farming()).toEqual({
        skill_id: "farming",
        name: "Farming",
        role: "producer",
        era: 2,
        share: 0.68,
        band_min: 0.2,
        band_max: 0.6,
        status: "above",
        judged: true,
        indicator: "Farming adoption at 68%, transition risk elevated",
      });
    });

    it("reads 40 farmers of 100 as inside the band", async () => {
      await start(2);
      await farmers(40, 100);
      await fixtures.resolveYear();
      expect(await farming()).toMatchObject({
        share: 0.4,
        status: "inside",
        indicator: "Farming adoption at 40%, within its safe range",
      });
    });

    it("gives the band of every skill of this era or earlier, and nothing about any character", async () => {
      await start(2);
      await farmers(10, 20);
      await fixtures.resolveYear();
      const response = await get("/api/world/adoption");
      const body = response.json();
      expect(body.year).toBe(20);
      expect(body.skills.map((skill: { skill_id: string }) => skill.skill_id)).toEqual([
        "hunting_gathering",
        "farming",
        "herding",
        "pottery_storage",
        "metalworking",
      ]);
      for (const skill of body.skills) {
        expect(skill.band_min).toBeGreaterThanOrEqual(0);
        expect(skill.band_max).toBeGreaterThan(skill.band_min);
      }
      expect(response.body).not.toMatch(/character|lineage|gold|action/i);
    });

    it("counts only the living, and answers before any year has resolved and with nobody alive", async () => {
      await start(2);
      const empty = await get("/api/world/adoption");
      expect(empty.statusCode).toBe(200);
      for (const skill of empty.json().skills) expect(skill.share).toBe(0);

      await farmers(5, 10);
      await fixtures.player("Dead", { state: "dead" });
      await fixtures.player("Queued", { state: "queued" });
      await fixtures.resolveYear();
      // 5 of the 10 living: the dead and the queued are not in the count.
      expect((await farming()).share).toBe(0.5);
    });
  });
});
