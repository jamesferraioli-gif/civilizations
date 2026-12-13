import {
  clearRulesetCache,
  createLineage,
  loadQueueStanding,
  loadRanking,
  publishRuleset,
  searchWorld,
} from "@civ/db";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import { RULESET_DEFAULTS, type Ruleset } from "@civ/rules";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildRegistry } from "./registry";
import { type ResolveYearDeps, resolveYear } from "./resolve-year";

// Runs against a private database on a local Postgres: CI's service or Docker Compose.
const databaseUrl = process.env.DATABASE_URL;
const YEAR = 20;

/** No die-offs, sickness or cataclysms: only births and the bots change anything. */
const NO_TRIGGER = { baseChance: 0, growth: 0, maxChance: 0 };
const BASE: Ruleset = {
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
/** Bots arrive all at once here, so a test can count them after one year. */
const QUIET: Ruleset = { ...BASE, bots: { ...BASE.bots, yearlyGrowth: 1000 } };
const withBots = (bots: Partial<Ruleset["bots"]>): Ruleset => ({
  ...QUIET,
  bots: { ...QUIET.bots, ...bots },
});
/** Small numbers, so a test can count everyone: 4 for each human, 10 at least, 12 at most. */
const SMALL = withBots({ perHuman: 4, minTotal: 10, maxTotal: 12 });

describe.skipIf(!isLocalDatabase(databaseUrl))("computer-run lineages, through the worker", () => {
  let database: TestDatabase;
  let worldId: number;
  let homelandId: number;
  let serial = 0;
  let ruleset: Ruleset = QUIET;
  const clock = new Date("2026-12-10T00:00:05Z");

  const deps = (bots = true): ResolveYearDeps => ({
    db: database.db,
    registry: buildRegistry(),
    now: () => clock,
    bots,
  });
  const resolve = (year = YEAR, bots = true) => resolveYear(deps(bots), worldId, year);

  async function setup(rules: Ruleset = QUIET) {
    await database.truncateAll();
    clearRulesetCache();
    ruleset = rules;
    await publishRuleset(database.db, rules, { notes: "test" });
    const [row] = await database.sql`
      insert into worlds (number, seed, current_year, era) values (1, 42, ${YEAR}, 1) returning id
    `;
    worldId = Number(row!.id);
    const [region] = await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered, food_reserve)
      values (${worldId}, 'Homeland', 'river_valley', 1000, true, 5000)
      returning id
    `;
    homelandId = Number(region!.id);
  }

  /** A human lineage. `living` gives it a character; otherwise it waits in the queue. */
  async function human(
    input: { living?: boolean; action?: string | null; year?: number; bot?: boolean } = {},
  ) {
    serial++;
    const [user] = await database.sql`
      insert into users (email) values (${`person${serial}@example.com`}) returning id
    `;
    const [lineage] = await database.sql`
      insert into lineages (user_id, name, lives, is_bot)
      values (${user!.id}, ${`Person ${serial}`}, 1, ${input.bot ?? false})
      returning id
    `;
    const lineageId = Number(lineage!.id);
    if (input.living === false) {
      await database.sql`
        insert into queue_entries (lineage_id, world_id, joined_at)
        values (${lineageId}, ${worldId}, ${`2026-12-09T0${serial % 10}:00:00Z`})
      `;
      return { lineageId, characterId: 0, userId: Number(user!.id) };
    }
    const [row] = await database.sql`
      insert into characters (lineage_id, world_id, region_id, born_year, learn_from_year)
      values (${lineageId}, ${worldId}, ${homelandId}, 1, 4)
      returning id
    `;
    const characterId = Number(row!.id);
    const action = input.action === undefined ? "work" : input.action;
    if (action) {
      await database.sql`
        insert into actions (character_id, year, action_type, submitted_at)
        values (${characterId}, ${input.year ?? YEAR}, ${action}, '2026-12-09T12:00:00Z')
      `;
    }
    return { lineageId, characterId, userId: Number(user!.id) };
  }

  const count = async (where: string) => {
    const [row] = await database.sql.unsafe(`select count(*)::int as n from ${where}`);
    return Number(row!.n);
  };
  const bots = () => count("lineages where is_bot and retired_at is null");
  const livingBots = () =>
    count(
      `characters c join lineages l on l.id = c.lineage_id
       where l.is_bot and c.died_year is null and c.world_id = ${worldId}`,
    );

  beforeAll(async () => {
    database = await createTestDatabase(databaseUrl!, "worker_bots");
  });
  afterAll(async () => {
    await database.destroy();
  });

  describe("how many there are", () => {
    it("fills a world with three humans out to a hundred, with names nobody else has", async () => {
      await setup();
      for (let index = 0; index < 3; index++) await human();
      await resolve();

      expect(await bots()).toBe(97);
      const names = await database.sql`select name from lineages where is_bot`;
      expect(new Set(names.map((row) => String(row.name).toLowerCase())).size).toBe(97);
      // Each has an account nothing can be delivered to, and no reminders.
      expect(
        await count(
          `users u join lineages l on l.user_id = u.id
           where l.is_bot and (u.email not like '%@bots.invalid' or u.reminder_opt_in)`,
        ),
      ).toBe(0);
    });

    it("adds them a few at a time by default: two a year, then a tenth more each year", async () => {
      await setup(BASE);
      const people = [];
      for (let index = 0; index < 5; index++) people.push(await human());
      const totals: number[] = [];
      for (let year = YEAR; year < YEAR + 12; year++) {
        if (year > YEAR) {
          for (const person of people) {
            await database.sql`
              insert into actions (character_id, year, action_type, submitted_at)
              values (${person.characterId}, ${year}, 'work', '2026-12-09T12:00:00Z')
            `;
          }
        }
        await resolve(year);
        totals.push(await bots());
      }
      // Two a night while the game is tiny, then three once it passes thirty.
      expect(totals.slice(0, 4)).toEqual([2, 4, 6, 8]);
      expect(totals[11]).toBe(24);
      // Nobody is left waiting: each night's arrivals are born that night.
      expect(await count("queue_entries")).toBe(0);
    });

    it("adds none with nobody playing, and none when the resolver is not asked to", async () => {
      await setup();
      await resolve();
      expect(await bots()).toBe(0);

      await setup();
      await human();
      await resolve(YEAR, false);
      expect(await bots()).toBe(0);
    });

    it("adds more as people join, and holds the total at the most", async () => {
      await setup(SMALL);
      await human();
      await resolve();
      // One human: filled out to ten.
      expect(await bots()).toBe(9);

      await human({ year: YEAR + 1 });
      await human({ year: YEAR + 1 });
      await resolve(YEAR + 1);
      // Three humans would call for twelve more; the most is twelve in all.
      expect(await bots()).toBe(9);

      await human({ year: YEAR + 2 });
      await resolve(YEAR + 2);
      // Four humans: one in, one out.
      expect(await bots()).toBe(8);
    });

    it("removes them all when switched off", async () => {
      await setup(SMALL);
      await human();
      await resolve();
      expect(await bots()).toBe(9);

      clearRulesetCache();
      await publishRuleset(database.db, withBots({ enabled: false }), { notes: "off" });
      await human({ year: YEAR + 1 });
      await resolve(YEAR + 1);
      expect(await bots()).toBe(0);
      expect(await livingBots()).toBe(0);
      expect(
        await count("queue_entries q join lineages l on l.id = q.lineage_id where l.is_bot"),
      ).toBe(0);
    });
  });

  describe("the queue", () => {
    it("lets every waiting human be born before any of them", async () => {
      await setup(SMALL);
      // Fifty living, so the year's births are few; three humans wait.
      for (let index = 0; index < 50; index++) await human();
      const waiting = [
        await human({ living: false }),
        await human({ living: false }),
        await human({ living: false }),
      ];
      await resolve();

      const born = await database.sql`
        select c.lineage_id, l.is_bot from characters c join lineages l on l.id = c.lineage_id
        where c.born_year = ${YEAR}
      `;
      expect(born.length).toBeGreaterThan(0);
      const humansBorn = born.filter((row) => !row.is_bot).map((row) => Number(row.lineage_id));
      const botsBorn = born.filter((row) => row.is_bot).length;
      // No bot is born while a human is still waiting.
      if (botsBorn > 0) expect(humansBorn).toHaveLength(waiting.length);
      else expect(humansBorn.length).toBe(Math.min(born.length, waiting.length));
    });

    it("tells a waiting human only how many people are ahead", async () => {
      await setup(QUIET);
      for (let index = 0; index < 30; index++) await human();
      await resolve();
      expect(
        await count("queue_entries q join lineages l on l.id = q.lineage_id where l.is_bot"),
      ).toBeGreaterThan(0);

      const late = await human({ living: false });
      const standing = await loadQueueStanding(database.db, late.userId, ruleset);
      expect(standing.status).toBe("queued");
      if (standing.status === "queued") expect(standing.position).toBe(1);
    });
  });

  describe("how they play", () => {
    /** A world with humans and living bots, ready for the year after the bots were born. */
    async function grown(actions: (string | null)[]) {
      await setup(QUIET);
      const founders = [];
      for (let index = 0; index < 4; index++) founders.push(await human());
      // Two years: bots are created and queued, then born.
      await resolve(YEAR);
      for (const founder of founders) {
        await database.sql`
          insert into actions (character_id, year, action_type, submitted_at)
          values (${founder.characterId}, ${YEAR + 1}, 'work', '2026-12-09T12:00:00Z')
        `;
      }
      await resolve(YEAR + 1);
      expect(await livingBots()).toBeGreaterThan(5);
      for (const [index, founder] of founders.entries()) {
        const action = actions[index] ?? null;
        if (!action) continue;
        await database.sql`
          insert into actions (character_id, year, action_type, submitted_at)
          values (${founder.characterId}, ${YEAR + 2}, ${action}, '2026-12-09T12:00:00Z')
        `;
      }
      return founders;
    }
    const played = () => database.sql`
      select c.id, l.is_bot, c.missed_turns, a.action_type
      from characters c
      join lineages l on l.id = c.lineage_id
      left join actions a on a.character_id = c.id and a.year = ${YEAR + 2}
      where c.world_id = ${worldId} and c.born_year <= ${YEAR + 1}
        and (c.died_year is null or c.died_year >= ${YEAR + 2})
    `;

    it("has each play a human's turn: nothing a human did not choose", async () => {
      await grown(["rest", "rest", "explore", "explore"]);
      await resolve(YEAR + 2);
      const rows = (await played()).filter((row) => row.is_bot);
      const chosen = new Set(rows.map((row) => row.action_type));
      expect(rows.length).toBeGreaterThan(5);
      expect([...chosen].every((action) => action === "rest" || action === "explore")).toBe(true);
      // With this many following four people, both choices are followed.
      expect(chosen.size).toBe(2);
    });

    it("has them all do what the only human did: one person's choice, magnified", async () => {
      await grown(["rest", "rest", "rest", "rest"]);
      await resolve(YEAR + 2);
      const rows = (await played()).filter((row) => row.is_bot);
      expect(rows.every((row) => row.action_type === "rest")).toBe(true);
    });

    it("misses the turn when the human it follows missed theirs, and counts the miss", async () => {
      await grown([null, null, null, null]);
      await resolve(YEAR + 2);
      const rows = (await played()).filter((row) => row.is_bot);
      expect(rows.every((row) => row.action_type === null)).toBe(true);
      expect(rows.every((row) => Number(row.missed_turns) >= 1)).toBe(true);
    });

    it("keeps turnout what the humans made it", async () => {
      await grown(["work", "work", null, null]);
      await resolve(YEAR + 2);
      const rows = (await played()).filter((row) => row.is_bot);
      const submitted = rows.filter((row) => row.action_type !== null).length;
      // Half the humans submitted: about half of those following them did.
      expect(submitted / rows.length).toBeGreaterThan(0.25);
      expect(submitted / rows.length).toBeLessThan(0.75);
    });

    it("plays the same year the same way twice", async () => {
      const run = async () => {
        serial = 5000;
        await grown(["rest", "explore", "work", null]);
        await resolve(YEAR + 2);
        const rows = await database.sql`
          select l.name, a.action_type
          from characters c
          join lineages l on l.id = c.lineage_id
          left join actions a on a.character_id = c.id and a.year = ${YEAR + 2}
          where l.is_bot and c.born_year <= ${YEAR + 1}
          order by l.name
        `;
        return rows.map((row) => `${row.name}:${row.action_type}`);
      };
      const first = await run();
      expect(await run()).toEqual(first);
    });
  });

  describe("making room", () => {
    it("removes one at once when a human joins a full world", async () => {
      await setup(SMALL);
      await human();
      await human();
      await human();
      await resolve();
      // Three humans and nine bots: twelve, the most.
      expect(await bots()).toBe(9);

      const [user] = await database.sql`
        insert into users (email) values ('newcomer@example.com') returning id
      `;
      const result = await createLineage(database.db, {
        userId: Number(user!.id),
        name: "Newcomer",
        now: clock,
        ruleset,
      });
      expect(result.status).toBe("created");
      expect(await bots()).toBe(8);
    });

    it("leaves them alone when a human joins a world with room", async () => {
      await setup(withBots({ perHuman: 4, minTotal: 10, maxTotal: 50 }));
      await human();
      await resolve();
      expect(await bots()).toBe(9);
      const [user] = await database.sql`
        insert into users (email) values ('newcomer@example.com') returning id
      `;
      await createLineage(database.db, {
        userId: Number(user!.id),
        name: "Newcomer",
        now: clock,
        ruleset,
      });
      expect(await bots()).toBe(9);
    });

    it("takes those waiting first; a living one is gone from the world at once", async () => {
      await setup(SMALL);
      await human();
      await resolve(YEAR);
      await resolve(YEAR + 1);
      await resolve(YEAR + 2);
      const living = await livingBots();
      const queued = await count(
        "queue_entries q join lineages l on l.id = q.lineage_id where l.is_bot",
      );
      expect(living).toBeGreaterThan(0);

      clearRulesetCache();
      await publishRuleset(
        database.db,
        withBots({ perHuman: living, minTotal: 1, maxTotal: 1 + living }),
        {
          notes: "smaller",
        },
      );
      await resolve(YEAR + 3);
      // Those waiting went first, and none of the living had to go.
      expect(await livingBots()).toBe(living);
      expect(await count("lineages where retired_at is not null")).toBeGreaterThanOrEqual(queued);

      clearRulesetCache();
      await publishRuleset(database.db, withBots({ enabled: false }), { notes: "off" });
      await resolve(YEAR + 4);
      expect(await livingBots()).toBe(0);
      const gone = await database.sql`
        select c.cause_of_death, c.died_year from characters c
        join lineages l on l.id = c.lineage_id
        where l.retired_at is not null and c.cause_of_death = 'departed'
      `;
      expect(gone.length).toBeGreaterThan(0);
      // Gone, not dead: nobody who left is waiting to be born again.
      expect(
        await count(
          "queue_entries q join lineages l on l.id = q.lineage_id where l.retired_at is not null",
        ),
      ).toBe(0);
      // And a departure is not a death in the year's public result.
      const [result] = await database.sql`
        select summary from year_results where world_id = ${worldId} and year = ${YEAR + 4}
      `;
      expect(JSON.stringify(result!.summary)).not.toContain("departed");
    });
  });

  describe("what players can see", () => {
    it("finds them by name, but never lists one among the records", async () => {
      await setup(QUIET);
      const person = await human();
      await resolve(YEAR);
      await database.sql`
        insert into actions (character_id, year, action_type, submitted_at)
        values (${person.characterId}, ${YEAR + 1}, 'work', '2026-12-09T12:00:00Z')
      `;
      await resolve(YEAR + 1);
      expect(await livingBots()).toBeGreaterThan(0);
      // Give one a record no human could match.
      const [bot] = await database.sql`
        update lineages set lives = 99, discoveries = 99, longest_life = 99
        where id = (
          select l.id from lineages l join characters c on c.lineage_id = l.id
          where l.is_bot and c.died_year is null limit 1
        )
        returning id, name
      `;

      for (const kind of [
        "oldest_living",
        "longest_life",
        "most_lives",
        "most_discoveries",
      ] as const) {
        const ranking = await loadRanking(database.db, kind, 10);
        expect(ranking.map((entry) => entry.lineageId)).toEqual([person.lineageId]);
      }
      const hits = await searchWorld(database.db, String(bot!.name), 5);
      expect(hits.map((hit) => hit.id)).toContain(Number(bot!.id));
      // Nothing returned says what it is.
      expect(JSON.stringify(hits)).not.toMatch(/bot|retired/i);
    });

    it("never gives one a title", async () => {
      await setup(QUIET);
      const person = await human();
      await resolve(YEAR);
      await database.sql`
        insert into actions (character_id, year, action_type, submitted_at)
        values (${person.characterId}, ${YEAR + 1}, 'work', '2026-12-09T12:00:00Z')
      `;
      await database.sql`update lineages set lives = 500 where is_bot`;
      await resolve(YEAR + 1);
      await resolve(YEAR + 2);
      expect(
        await count("lineage_titles t join lineages l on l.id = t.lineage_id where l.is_bot"),
      ).toBe(0);
    });

    it("no longer finds one that has left", async () => {
      await setup(SMALL);
      await human();
      await resolve();
      const [bot] = await database.sql`select id, name from lineages where is_bot limit 1`;
      clearRulesetCache();
      await publishRuleset(database.db, withBots({ enabled: false }), { notes: "off" });
      await human({ year: YEAR + 1 });
      await resolve(YEAR + 1);
      const hits = await searchWorld(database.db, String(bot!.name), 5);
      expect(hits.map((hit) => hit.id)).not.toContain(Number(bot!.id));
    });
  });
});
