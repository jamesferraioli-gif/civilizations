import {
  addGoldEntry,
  backfillGoals,
  bornNow,
  clearRulesetCache,
  inTransaction,
  publishRuleset,
} from "@civ/db";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import { RULESET_DEFAULTS, type Ruleset, killCharacters, registerStep } from "@civ/rules";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildRegistry } from "./registry";
import { type ResolveYearDeps, resolveYear } from "./resolve-year";

// Runs against a private database on a local Postgres: CI's service or Docker Compose.
const databaseUrl = process.env.DATABASE_URL;
const YEAR = 20;

/** No die-offs, sickness or cataclysms: a test's year goes exactly as it sets it up. */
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
  births: { ...RULESET_DEFAULTS.births, shortfallBirthShare: 1, unrestBirthShare: 1 },
};

describe.skipIf(!isLocalDatabase(databaseUrl))("gold and skills, through the worker", () => {
  let database: TestDatabase;
  let worldId: number;
  let homelandId: number;
  let serial = 0;
  const clock = new Date("2026-12-10T00:00:05Z");

  const deps = (overrides: Partial<ResolveYearDeps> = {}): ResolveYearDeps => ({
    db: database.db,
    registry: buildRegistry(),
    now: () => clock,
    ...overrides,
  });
  const resolve = (overrides: Partial<ResolveYearDeps> = {}, year = YEAR) =>
    resolveYear(deps(overrides), worldId, year);

  async function setup(era: number, ruleset: Ruleset = QUIET, reserve = 500) {
    await database.truncateAll();
    clearRulesetCache();
    await publishRuleset(database.db, ruleset, { notes: "test" });
    const [row] = await database.sql`
      insert into worlds (number, seed, current_year, era) values (1, 42, ${YEAR}, ${era})
      returning id
    `;
    worldId = Number(row!.id);
    const [region] = await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered, food_reserve)
      values (${worldId}, 'Homeland', 'river_valley', 1000, true, ${reserve}) returning id
    `;
    homelandId = Number(region!.id);
  }

  interface Life {
    action?: string | null;
    gold?: number;
    skill?: string;
    level?: number;
    bornYear?: number;
    learn?: { skill: string; mode: "learn" | "upgrade" };
    goals?: { id: string; progress?: number }[];
    submittedAt?: string;
  }

  /** One living character, with a ledger that matches their gold. */
  async function character(name: string, life: Life = {}) {
    serial++;
    const [user] = await database.sql`
      insert into users (email) values (${`${name}${serial}@example.com`}) returning id
    `;
    const [lineage] = await database.sql`
      insert into lineages (user_id, name, lives) values (${user!.id}, ${`${name} ${serial}`}, 1)
      returning id
    `;
    const bornYear = life.bornYear ?? 1;
    const [row] = await database.sql`
      insert into characters
        (lineage_id, world_id, region_id, born_year, learn_from_year, gold, skill_id, skill_level)
      values (${lineage!.id}, ${worldId}, ${homelandId}, ${bornYear}, ${bornYear + 3},
              ${life.gold ?? 0}, ${life.skill ?? null}, ${life.skill ? (life.level ?? 1) : 0})
      returning id
    `;
    const id = Number(row!.id);
    if (life.gold) {
      await database.sql`
        insert into gold_entries (character_id, year, amount, reason)
        values (${id}, ${Math.max(bornYear, 1)}, ${life.gold}, 'daily')
      `;
    }
    const action = life.action === undefined ? "work" : life.action;
    if (action) {
      await database.sql`
        insert into actions (character_id, year, action_type, target_skill_id, learn_mode, submitted_at)
        values (${id}, ${YEAR}, ${action}, ${life.learn?.skill ?? null}, ${life.learn?.mode ?? null},
                ${life.submittedAt ?? "2026-12-09T12:00:00Z"})
      `;
    }
    for (const goal of life.goals ?? []) {
      await database.sql`
        insert into character_goals (character_id, goal_id, progress)
        values (${id}, ${goal.id}, ${goal.progress ?? 0})
      `;
    }
    return { id, lineageId: Number(lineage!.id) };
  }

  const crowd = async (count: number, life: Life = {}) => {
    const made = [];
    for (let index = 0; index < count; index++) made.push(await character("crowd", life));
    return made;
  };

  const row = async (id: number) =>
    (await database.sql`select * from characters where id = ${id}`)[0]!;
  const ledger = async (id: number, year = YEAR) =>
    (
      await database.sql`
        select reason, amount from gold_entries
        where character_id = ${id} and year = ${year} order by id
      `
    ).map((entry) => [entry.reason, entry.amount]);
  const lineage = async (id: number) =>
    (await database.sql`select * from lineages where id = ${id}`)[0]!;
  const summary = async (year = YEAR) =>
    (await database.sql`select summary from year_results where year = ${year}`)[0]!.summary;
  /** Kills the named characters in the attrition step, as a die-off would. */
  const killing = (ids: number[]) => {
    const registry = buildRegistry();
    registerStep(registry, "attrition", {
      name: "test-kill",
      run: (state) => killCharacters(state, ids, "attrition"),
    });
    return { registry };
  };
  /** Makes every explorer find something. */
  const certainDiscovery: Ruleset = {
    ...QUIET,
    stoneAge: { ...QUIET.stoneAge, exploreDiscoveryChance: 1 },
  };

  beforeAll(async () => {
    database = await createTestDatabase(databaseUrl!, "worker_gold_skills");
  });
  afterAll(async () => {
    await database.destroy();
  });
  beforeEach(() => {
    serial = 0;
  });

  describe("the skill catalogue in the database", () => {
    it("is seeded with every skill, as the catalogue document lists them", async () => {
      await setup(1);
      const skills = await database.sql`select * from skills order by era, id`;
      expect(skills).toHaveLength(54);
      expect(skills.filter((skill) => skill.era === 1).map((skill) => skill.name)).toEqual([
        "Hunting and gathering",
      ]);
      expect(
        skills
          .filter((skill) => skill.era === 2)
          .map((skill) => skill.name)
          .sort(),
      ).toEqual(["Farming", "Herding", "Pottery and storage"]);
      const farming = skills.find((skill) => skill.id === "farming")!;
      expect(farming).toMatchObject({ is_gateway: true, cost: 0, upgrade_costs: [15, 40] });
      expect(skills.find((skill) => skill.id === "hunting_gathering")).toMatchObject({
        is_starting: true,
        cost: 0,
      });
      expect(skills.find((skill) => skill.id === "warfare")).toMatchObject({ era: 4, cost: 5 });
      expect(skills.find((skill) => skill.id === "generation_ships")!.era).toBe(15);
    });

    it("refuses a role outside the four", async () => {
      await setup(1);
      await expect(
        database.sql`update skills set role = 'wizard' where id = 'farming'`,
      ).rejects.toThrow(/skills_role_valid/);
    });
  });

  describe("the ledger", () => {
    it("writes no gold entry at all in a Stone Age year", async () => {
      await setup(1, certainDiscovery);
      const worker = await character("Ash");
      await character("Birch", { action: "explore" });
      await character("Cedar", { action: "rest" });
      expect(await resolve()).toMatchObject({ status: "resolved", deaths: 0 });
      expect(await database.sql`select id from gold_entries`).toHaveLength(0);
      expect((await row(worker.id)).gold).toBe(0);
    });

    it("pays 1 gold to a survivor who worked or explored after the Stone Age, none for rest", async () => {
      await setup(2);
      const worker = await character("Ash");
      const explorer = await character("Birch", { action: "explore" });
      const rester = await character("Cedar", { action: "rest" });
      const missed = await character("Dune", { action: null });
      await crowd(6);
      await resolve();
      expect(await ledger(worker.id)).toEqual([["daily", 1]]);
      expect(await ledger(explorer.id)).toEqual([["daily", 1]]);
      expect(await ledger(rester.id)).toEqual([]);
      // A missed turn's default Work is paid as Work.
      expect(await ledger(missed.id)).toEqual([["daily", 1]]);
      expect((await row(worker.id)).gold).toBe(1);
      expect((await row(rester.id)).gold).toBe(0);
    });

    it("pays 10 gold for a discovery on top of the year, and credits the lineage", async () => {
      await setup(2, certainDiscovery);
      const explorer = await character("Ash", { action: "explore" });
      await crowd(5);
      await resolve();
      expect(await ledger(explorer.id)).toEqual([
        ["daily", 1],
        ["discovery", 10],
      ]);
      expect((await row(explorer.id)).gold).toBe(11);
      expect((await lineage(explorer.lineageId)).discoveries).toBe(1);
      // Named for the chronicle: who, and what kind.
      expect((await summary()).discoveries).toEqual([
        { lineageId: explorer.lineageId, kind: "knowledge" },
      ]);
      // One discovery earns the first discovery title.
      expect(
        await database.sql`select title, earned_year from lineage_titles where lineage_id = ${explorer.lineageId}`,
      ).toEqual([{ title: "Pathfinder", earned_year: YEAR }]);
    });

    it("pays 1 extra for Work in a food deficit, and none in a year without one", async () => {
      await setup(2);
      const worker = await character("Ash");
      await crowd(8, { action: "rest" });
      await resolve();
      expect(await ledger(worker.id)).toEqual([
        ["daily", 1],
        ["deficit_work", 1],
      ]);

      await setup(2);
      const fed = await character("Ash");
      await crowd(8);
      await resolve();
      expect(await ledger(fed.id)).toEqual([["daily", 1]]);
    });

    it("destroys a dead character's gold and skill, and starts their next life with nothing", async () => {
      await setup(2);
      const doomed = await character("Ash", { gold: 30, skill: "farming", level: 2 });
      await crowd(5);
      // The lineage of the dead goes to the queue; with the world this small it is reborn at once.
      expect(await resolve(killing([doomed.id]))).toMatchObject({ status: "resolved", deaths: 1 });

      const dead = await row(doomed.id);
      expect(dead).toMatchObject({ gold: 0, skill_id: null, skill_level: 0, died_year: YEAR });
      expect(await ledger(doomed.id)).toEqual([["destroyed", -30]]);
      // No credit remains: the ledger adds up to nothing, and nothing was paid for the year.
      const [left] = await database.sql`
        select coalesce(sum(amount), 0)::int as total from gold_entries where character_id = ${doomed.id}
      `;
      expect(left!.total).toBe(0);

      const born = await bornNow(database.db, {
        lineageId: doomed.lineageId,
        ruleset: { ...QUIET, births: { ...QUIET.births, openBelow: 1000 } },
        now: clock,
      });
      expect(born.status).toBe("born");
      const [next] = await database.sql`
        select * from characters where lineage_id = ${doomed.lineageId} and died_year is null
      `;
      expect(next).toMatchObject({ gold: 0, skill_id: null, skill_level: 0 });
      expect(Number(next!.id)).not.toBe(doomed.id);
    });

    it("keeps every balance equal to the sum of its ledger", async () => {
      await setup(2, certainDiscovery);
      await character("Ash", { gold: 7, action: "explore" });
      await character("Birch", {
        gold: 20,
        skill: "farming",
        learn: { skill: "farming", mode: "upgrade" },
        action: "learn",
      });
      const doomed = await character("Cedar", { gold: 12 });
      await crowd(4);
      await resolve(killing([doomed.id]));
      const rows = await database.sql`
        select c.id, c.gold, coalesce(sum(e.amount), 0)::int as ledger
        from characters c left join gold_entries e on e.character_id = c.id group by c.id
      `;
      for (const entry of rows) expect(entry.gold).toBe(entry.ledger);
    });

    it("never pays twice: resolving the same year again changes nothing", async () => {
      await setup(2);
      const worker = await character("Ash");
      await crowd(3);
      await resolve();
      expect(await resolve()).toMatchObject({ status: "already_finished" });
      expect(await ledger(worker.id)).toEqual([["daily", 1]]);
      expect((await row(worker.id)).gold).toBe(1);
      // And the database itself refuses a second payment for the same year and reason.
      await expect(
        database.sql`
          insert into gold_entries (character_id, year, amount, reason)
          values (${worker.id}, ${YEAR}, 1, 'daily')
        `,
      ).rejects.toThrow(/gold_entries_character_year_reason_key/);
    });

    it("spends through one function that refuses to go below zero", async () => {
      await setup(2);
      const owner = await character("Ash", { gold: 6 });
      const spend = (amount: number) =>
        inTransaction(database.db, (tx) =>
          addGoldEntry(tx, { characterId: owner.id, year: YEAR, amount, reason: "donation" }),
        );
      expect(await spend(-4)).toEqual({ status: "ok", balance: 2 });
      expect(await spend(-3)).toEqual({ status: "insufficient_gold", balance: 2 });
      expect((await row(owner.id)).gold).toBe(2);
      // Two spends at once cannot both go through.
      const results = await Promise.all([spend(-2), spend(-2)]);
      expect(results.map((result) => result.status).sort()).toEqual(["insufficient_gold", "ok"]);
      expect((await row(owner.id)).gold).toBe(0);
    });
  });

  describe("learning", () => {
    it("teaches free Farming in the Stone Age to a character with no gold", async () => {
      await setup(1);
      const learner = await character("Ash", {
        action: "learn",
        learn: { skill: "farming", mode: "learn" },
      });
      await crowd(4);
      await resolve();
      expect(await row(learner.id)).toMatchObject({ skill_id: "farming", skill_level: 1, gold: 0 });
      expect(await ledger(learner.id)).toEqual([]);
      expect((await summary()).learning).toEqual({ learned: { farming: 1 }, upgrades: 0 });
    });

    it("takes 5 gold for a skill, leaving 0, and writes a learn_spend entry", async () => {
      await setup(2);
      const learner = await character("Ash", {
        gold: 5,
        action: "learn",
        learn: { skill: "herding", mode: "learn" },
      });
      await crowd(4);
      await resolve();
      // 5 spent on the skill, then 1 earned for the year.
      expect(await ledger(learner.id)).toEqual([
        ["learn_spend", -5],
        ["daily", 1],
      ]);
      expect(await row(learner.id)).toMatchObject({ skill_id: "herding", skill_level: 1, gold: 1 });
    });

    it("upgrades for 15 and then 40", async () => {
      await setup(2);
      const first = await character("Ash", {
        gold: 15,
        skill: "farming",
        level: 1,
        action: "learn",
        learn: { skill: "farming", mode: "upgrade" },
      });
      const second = await character("Birch", {
        gold: 40,
        skill: "farming",
        level: 2,
        action: "learn",
        learn: { skill: "farming", mode: "upgrade" },
      });
      await crowd(4);
      await resolve();
      expect(await ledger(first.id)).toContainEqual(["learn_spend", -15]);
      expect(await row(first.id)).toMatchObject({ skill_level: 2 });
      expect(await ledger(second.id)).toContainEqual(["learn_spend", -40]);
      expect(await row(second.id)).toMatchObject({ skill_level: 3 });
    });

    it("replaces the old skill: exactly one skill, back at level 1, gold reduced by the cost", async () => {
      await setup(2);
      const learner = await character("Ash", {
        gold: 9,
        skill: "farming",
        level: 3,
        action: "learn",
        learn: { skill: "herding", mode: "learn" },
      });
      await crowd(4);
      await resolve();
      expect(await row(learner.id)).toMatchObject({ skill_id: "herding", skill_level: 1, gold: 5 });
    });

    it("makes a farmer's work feed more people than an unskilled worker's", async () => {
      await setup(2);
      await crowd(10, { skill: "farming" });
      await resolve();
      const withFarmers = (await summary()).tally.food.produced;
      await setup(2);
      await crowd(10);
      await resolve();
      // A world this far on with no politics recorded starts as a chiefdom, which
      // takes a twentieth of the food in tribute: 40 x 0.95.
      expect(withFarmers).toBe(38);
      // Unskilled, they are still hunting and gathering: a quarter less in a later era.
      expect((await summary()).tally.food.produced).toBe(14.25);
    });
  });

  describe("adoption", () => {
    it("publishes each skill's share against its band with the year", async () => {
      await setup(2);
      await crowd(17, { skill: "farming" });
      await crowd(8);
      await resolve();
      const shares = (await summary()).adoption.shares;
      expect(
        shares.find((entry: { skillId: string }) => entry.skillId === "farming"),
      ).toMatchObject({
        share: 0.68,
        status: "above",
        indicator: "Farming adoption at 68%, transition risk elevated",
      });
      // The warning the dashboard shows comes from the same numbers.
      expect((await summary()).attrition.risks).toContainEqual(
        expect.objectContaining({
          trigger: "skill_out_of_band",
          reason: expect.stringMatching(/^Farming adoption at 68%, transition risk/),
        }),
      );
    });

    it("leaves the year exactly as it was when every skill is inside its band", async () => {
      await setup(2);
      await crowd(10, { skill: "farming" });
      await crowd(15);
      await resolve();
      const result = await summary();
      expect(result.adoption.risk).toBe(0);
      expect(
        result.attrition.risks.filter(
          (risk: { trigger: string }) => risk.trigger === "skill_out_of_band",
        ),
      ).toEqual([]);
    });
  });

  describe("goals", () => {
    it("gives a newborn exactly three different goals, from this era or the general pool", async () => {
      await setup(1);
      await crowd(30);
      const [user] =
        await database.sql`insert into users (email) values ('q@example.com') returning id`;
      const [waiting] = await database.sql`
        insert into lineages (user_id, name) values (${user!.id}, 'Waiting') returning id
      `;
      await database.sql`
        insert into queue_entries (lineage_id, world_id) values (${waiting!.id}, ${worldId})
      `;
      expect(await resolve()).toMatchObject({ births: 1 });
      const drawn = await database.sql`
        select g.id, g.era from character_goals cg
        join characters c on c.id = cg.character_id join goals g on g.id = cg.goal_id
        where c.lineage_id = ${waiting!.id}
      `;
      expect(drawn).toHaveLength(3);
      expect(new Set(drawn.map((goal) => goal.id)).size).toBe(3);
      for (const goal of drawn) expect([null, 1]).toContain(goal.era);
    });

    it("gives three goals to a character born before goals existed, once", async () => {
      await setup(1);
      const old = await character("Ash");
      const has = await character("Birch", { goals: [{ id: "make_discovery" }] });
      expect(await backfillGoals(database.db)).toBe(1);
      const count = async (id: number) =>
        (await database.sql`select goal_id from character_goals where character_id = ${id}`).length;
      expect(await count(old.id)).toBe(3);
      expect(await count(has.id)).toBe(1);
      // A second deploy changes nothing.
      expect(await backfillGoals(database.db)).toBe(0);
      expect(await count(old.id)).toBe(3);
    });

    it("counts a survived year, and pays 5 gold and credits the lineage on completion, once", async () => {
      await setup(2);
      const nearly = await character("Ash", { goals: [{ id: "survive_ten_years", progress: 9 }] });
      const early = await character("Birch", { goals: [{ id: "survive_ten_years", progress: 3 }] });
      await crowd(4);
      await resolve();
      expect(
        await database.sql`
          select progress, completed_year from character_goals where character_id = ${nearly.id}
        `,
      ).toEqual([{ progress: 10, completed_year: YEAR }]);
      expect(await ledger(nearly.id)).toEqual([
        ["daily", 1],
        ["goal", 5],
      ]);
      expect((await lineage(nearly.lineageId)).goals_completed).toBe(1);
      expect(
        await database.sql`
          select progress, completed_year from character_goals where character_id = ${early.id}
        `,
      ).toEqual([{ progress: 4, completed_year: null }]);

      // The next year: a completed goal is not judged or paid again.
      await database.sql`
        insert into actions (character_id, year, action_type) values (${nearly.id}, ${YEAR + 1}, 'work')
      `;
      await resolve({}, YEAR + 1);
      expect(await ledger(nearly.id, YEAR + 1)).toEqual([["daily", 1]]);
      expect((await lineage(nearly.lineageId)).goals_completed).toBe(1);
    });

    it("pays nothing for a goal to a character who died that year, and keeps what was completed before", async () => {
      await setup(2);
      const doomed = await character("Ash", { goals: [{ id: "survive_ten_years", progress: 9 }] });
      await database.sql`update lineages set goals_completed = 2 where id = ${doomed.lineageId}`;
      await crowd(4);
      await resolve(killing([doomed.id]));
      expect(await ledger(doomed.id)).toEqual([]);
      expect(
        await database.sql`
          select progress, completed_year from character_goals where character_id = ${doomed.id}
        `,
      ).toEqual([{ progress: 9, completed_year: null }]);
      expect((await lineage(doomed.lineageId)).goals_completed).toBe(2);
    });

    it("completes first-hundred for the 100th to learn the gateway skill and not the 101st", async () => {
      await setup(1);
      // 98 learned Farming in earlier years, by the published results.
      await database.sql`
        insert into year_results (world_id, year, summary)
        values (${worldId}, ${YEAR - 1}, ${JSON.stringify({ learning: { learned: { farming: 98 } } })}::text::jsonb)
      `;
      const learn = { skill: "farming", mode: "learn" as const };
      const goals = [{ id: "gateway_first_hundred" }];
      const late = await character("Late", {
        action: "learn",
        learn,
        goals,
        submittedAt: "2026-12-09T20:00:00Z",
      });
      const first = await character("First", {
        action: "learn",
        learn,
        goals,
        submittedAt: "2026-12-09T08:00:00Z",
      });
      const second = await character("Second", {
        action: "learn",
        learn,
        goals,
        submittedAt: "2026-12-09T09:00:00Z",
      });
      await crowd(4);
      await resolve();
      const completed = async (id: number) =>
        (
          await database.sql`select completed_year from character_goals where character_id = ${id}`
        )[0]!.completed_year;
      expect(await completed(first.id)).toBe(YEAR);
      expect(await completed(second.id)).toBe(YEAR);
      expect(await completed(late.id)).toBeNull();
    });
  });

  describe("the lineage record", () => {
    it("keeps the longest life at death, and never lowers it", async () => {
      await setup(2);
      // Born in year 1, dies in year 20: a life of 19.
      const longer = await character("Ash");
      const shorter = await character("Birch");
      await database.sql`update lineages set longest_life = 5 where id = ${longer.lineageId}`;
      await database.sql`update lineages set longest_life = 40 where id = ${shorter.lineageId}`;
      await crowd(4);
      await resolve(killing([longer.id, shorter.id]));
      expect((await lineage(longer.lineageId)).longest_life).toBe(19);
      expect((await lineage(shorter.lineageId)).longest_life).toBe(40);
    });

    it("credits a die-off to those who lived through it, and not to its dead or the newborn", async () => {
      await setup(2);
      const survivor = await character("Ash");
      const victim = await character("Birch");
      await crowd(30);
      const [user] =
        await database.sql`insert into users (email) values ('q@example.com') returning id`;
      const [waiting] = await database.sql`
        insert into lineages (user_id, name) values (${user!.id}, 'Waiting') returning id
      `;
      await database.sql`
        insert into queue_entries (lineage_id, world_id) values (${waiting!.id}, ${worldId})
      `;
      // A real die-off: the attrition summary records the deaths.
      const registry = buildRegistry();
      registerStep(registry, "attrition", {
        name: "test-die-off",
        run: (state) => ({
          ...killCharacters(state, [victim.id], "attrition"),
          summary: {
            ...state.summary,
            attrition: { risks: [], fired: ["density"], toll: 0.1, deaths: 1 },
          },
        }),
      });
      await resolve({ registry });
      expect((await lineage(survivor.lineageId)).die_offs_survived).toBe(1);
      expect((await lineage(victim.lineageId)).die_offs_survived).toBe(0);
      expect((await lineage(Number(waiting!.id))).die_offs_survived).toBe(0);
    });

    it("credits a new era to every lineage alive when it begins, and not to the queued", async () => {
      await setup(2);
      const living = await character("Ash");
      await crowd(30);
      const [user] =
        await database.sql`insert into users (email) values ('q@example.com') returning id`;
      const [waiting] = await database.sql`
        insert into lineages (user_id, name) values (${user!.id}, 'Waiting') returning id
      `;
      const registry = buildRegistry();
      registerStep(registry, "eraCheck", {
        name: "test-advance",
        run: (state) => ({ ...state, world: { ...state.world, era: state.world.era + 1 } }),
      });
      await resolve({ registry });
      expect((await lineage(living.lineageId)).eras_witnessed).toBe(1);
      expect((await lineage(Number(waiting!.id))).eras_witnessed).toBe(0);
    });

    it("awards a title once, the year its threshold is first met", async () => {
      await setup(2);
      const elder = await character("Ash", { bornYear: 1 });
      await database.sql`update lineages set longest_life = 24 where id = ${elder.lineageId}`;
      await crowd(4);
      // Dies at 19: under the threshold of 25, the record stays at 24. No title.
      await resolve(killing([elder.id]));
      expect(
        await database.sql`select title from lineage_titles where lineage_id = ${elder.lineageId}`,
      ).toEqual([]);

      await database.sql`update lineages set longest_life = 25 where id = ${elder.lineageId}`;
      const [again] = await database.sql`
        insert into characters (lineage_id, world_id, region_id, born_year)
        values (${elder.lineageId}, ${worldId}, ${homelandId}, ${YEAR}) returning id
      `;
      await database.sql`delete from queue_entries where lineage_id = ${elder.lineageId}`;
      await resolve(killing([Number(again!.id)]), YEAR + 1);
      await database.sql`delete from queue_entries where lineage_id = ${elder.lineageId}`;
      const titles = () =>
        database.sql`select title, earned_year from lineage_titles where lineage_id = ${elder.lineageId}`;
      expect(await titles()).toEqual([{ title: "Elder", earned_year: YEAR + 1 }]);
      // Met again the next year: still one row.
      const [third] = await database.sql`
        insert into characters (lineage_id, world_id, region_id, born_year)
        values (${elder.lineageId}, ${worldId}, ${homelandId}, ${YEAR + 1}) returning id
      `;
      await resolve(killing([Number(third!.id)]), YEAR + 2);
      expect(await titles()).toEqual([{ title: "Elder", earned_year: YEAR + 1 }]);
    });
  });
});
