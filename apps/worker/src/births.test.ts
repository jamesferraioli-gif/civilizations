import { bornNow, clearRulesetCache, publishRuleset } from "@civ/db";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import { RULESET_DEFAULTS, type Ruleset, killCharacters, registerStep } from "@civ/rules";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildRegistry } from "./registry";
import { type ResolveYearDeps, resolveYear } from "./resolve-year";

// Runs against a private database on a local Postgres: CI's service or Docker Compose.
const databaseUrl = process.env.DATABASE_URL;
const YEAR = 10;

/**
 * The deployed rules with attrition switched off, for tests of births: a
 * crowded or hungry test world would otherwise lose people to it. Attrition has
 * its own tests below, with its triggers on.
 */
const NO_TRIGGER = { baseChance: 0, growth: 0, maxChance: 0 };
const RULES: Ruleset = {
  ...RULESET_DEFAULTS,
  attrition: {
    ...RULESET_DEFAULTS.attrition,
    triggers: {
      era_transition: NO_TRIGGER,
      skill_out_of_band: NO_TRIGGER,
      food_shortage_or_surplus: NO_TRIGGER,
      density: NO_TRIGGER,
      low_stability: NO_TRIGGER,
    },
    // Hunger kills in its own tests (packages/rules hard-times.test.ts).
    starvationShare: 0,
  },
  // Births and stability in hard times have their own tests in the rules package.
  births: { ...RULESET_DEFAULTS.births, shortfallBirthShare: 1, unrestBirthShare: 1 },
  stability: {
    ...RULESET_DEFAULTS.stability,
    missedTurnPenalty: 0,
    crowdingPenalty: 0,
    surplusPenalty: 0,
  },
};

describe.skipIf(!isLocalDatabase(databaseUrl))("births and the rebirth queue", () => {
  let database: TestDatabase;
  let worldId: number;
  let homelandId: number;
  let clock: Date;
  let year: number;

  const deps = (overrides: Partial<ResolveYearDeps> = {}): ResolveYearDeps => ({
    db: database.db,
    // The registry the deployed worker runs, with the real births step.
    registry: buildRegistry(),
    now: () => clock,
    ...overrides,
  });

  /** Resolves the current year and moves the clock on a day. */
  async function resolve(overrides: Partial<ResolveYearDeps> = {}) {
    const result = await resolveYear(deps(overrides), worldId, year);
    if (result.status !== "resolved") throw new Error(`year ${year}: ${JSON.stringify(result)}`);
    year++;
    clock = new Date(clock.getTime() + 24 * 60 * 60 * 1000);
    return result;
  }

  /** Creates `count` lineages named `prefix1..N`, each with its own user. Returns their ids in order. */
  async function lineages(prefix: string, count: number): Promise<number[]> {
    const rows = await database.sql`
      with new_users as (
        insert into users (email)
        select ${prefix} || n || '@example.com' from generate_series(1, ${count}) as n
        returning id, email
      )
      insert into lineages (user_id, name)
      select id, split_part(email, '@', 1) from new_users order by id
      returning id
    `;
    return rows.map((row) => Number(row.id)).sort((a, b) => a - b);
  }

  /** Gives each lineage a living character. */
  async function living(lineageIds: number[]) {
    await database.sql`
      insert into characters (lineage_id, world_id, region_id, born_year)
      select id, ${worldId}, ${homelandId}, 1 from unnest(${lineageIds}::bigint[]) as id
    `;
  }

  /** Puts lineages in the queue, one second apart from `from`, in the order given. */
  async function enqueue(lineageIds: number[], from: string, secondsApart = 1) {
    await database.sql`
      insert into queue_entries (lineage_id, world_id, joined_at)
      select id, ${worldId}, ${from}::timestamptz + (position - 1) * ${secondsApart} * interval '1 second'
      from unnest(${lineageIds}::bigint[]) with ordinality as entry(id, position)
    `;
  }

  const queue = () =>
    database.sql`
      select lineage_id, projected_birth_year, joined_at
      from queue_entries where world_id = ${worldId} order by joined_at, id
    `;
  const queueIds = async () => (await queue()).map((row) => Number(row.lineage_id));
  const livingCount = async () =>
    Number(
      (await database.sql`select count(*)::int as n from characters where died_year is null`)[0]!.n,
    );

  beforeAll(async () => {
    database = await createTestDatabase(databaseUrl!, "worker_births");
  });

  beforeEach(async () => {
    await database.truncateAll();
    clearRulesetCache();
    clock = new Date("2026-12-10T00:00:05Z");
    year = YEAR;
    // The deployed registry also rolls for sickness and cataclysms. Both are
    // switched off here so each year's deaths are exactly the ones a test sets up.
    await publishRuleset(
      database.db,
      {
        ...RULES,
        risk: { ...RULESET_DEFAULTS.risk, sicknessBaseChance: 0 },
        cataclysm: { ...RULESET_DEFAULTS.cataclysm, dailyChance: 0 },
        // The yearly rate on its own: the queue boost has its own test below.
        births: { ...RULES.births, queueShare: 0 },
      },
      { notes: "test" },
    );
    const [row] = await database.sql`
      insert into worlds (number, seed, current_year) values (1, 42, ${YEAR}) returning id
    `;
    worldId = Number(row!.id);
    const [region] = await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered)
      values (${worldId}, 'Homeland', 'river_valley', 150, true) returning id
    `;
    homelandId = Number(region!.id);
  });

  afterAll(async () => {
    await database.destroy();
  });

  it("admits at most 5 when 100 live and the cap is 1,000, even with 500 in the queue", async () => {
    await living(await lineages("alive", 100));
    await enqueue(await lineages("waiting", 500), "2026-12-01T00:00:00Z");

    const result = await resolve();
    expect(result).toMatchObject({ births: 5, living: 105 });
    expect(await livingCount()).toBe(105);
    expect(await queue()).toHaveLength(495);

    const [summary] = await database.sql`select summary from year_results where year = ${YEAR}`;
    expect(summary!.summary.births).toEqual({
      born: 5,
      waiting: 495,
      populationCap: 1000,
      newAge: false,
      heldBack: null,
    });
  });

  it("admits strictly in order of joined_at, with ties broken by id", async () => {
    await living(await lineages("alive", 60));
    const [a, b, c, d, e] = await lineages("waiting", 5);
    // d joined first. a, b and c all joined at the same instant. e joined last.
    await enqueue([d!], "2026-12-01T00:00:00Z");
    // Inserted c, a, b: with one joined_at, their queue ids are in that order.
    await enqueue([c!, a!, b!], "2026-12-02T00:00:00Z", 0);
    await enqueue([e!], "2026-12-03T00:00:00Z");

    // 60 living: three births.
    await resolve();
    const born = await database.sql`
      select lineage_id from characters where born_year = ${YEAR} order by id
    `;
    expect(born.map((row) => Number(row.lineage_id))).toEqual([d, c, a]);
    expect(await queueIds()).toEqual([b, e]);
  });

  it("gives a newborn nothing: no gold, born this year, and three years before they can learn", async () => {
    await living(await lineages("alive", 20));
    const [newcomer] = await lineages("waiting", 1);
    await enqueue([newcomer!], "2026-12-01T00:00:00Z");
    await database.sql`update lineages set lives = 4 where id = ${newcomer!}`;

    await resolve();

    const [row] = await database.sql`
      select * from characters where lineage_id = ${newcomer!}
    `;
    expect(row).toMatchObject({
      gold: 0,
      born_year: YEAR,
      learn_from_year: YEAR + 3,
      missed_turns: 0,
      default_action: "work",
      died_year: null,
      briefing_seen: false,
    });
    expect(Number(row!.region_id)).toBe(homelandId);
    // One more life on the lineage's record.
    const [lineage] = await database.sql`select lives from lineages where id = ${newcomer!}`;
    expect(lineage!.lives).toBe(5);
    // No skill column exists yet: skills arrive with the skill catalogue part.
  });

  it("keeps the cap after a die-off, and limits the next year's births to 5% of the survivors", async () => {
    const alive = await lineages("alive", 100);
    await living(alive);
    await enqueue(await lineages("waiting", 300), "2026-12-01T00:00:00Z");

    // A die-off takes 60 of the 100 this year. Births come first: 5.
    const registry = buildRegistry();
    registerStep(registry, "attrition", {
      name: "famine",
      run: (state) =>
        state.world.year === YEAR
          ? killCharacters(
              state,
              state.characters.slice(0, 60).map((entry) => entry.id),
              "famine",
            )
          : state,
    });
    const first = await resolve({ registry });
    expect(first).toMatchObject({ births: 5, deaths: 60, living: 45 });

    // Next year: 45 living. 5% is 2.25, so 3 are born. The room under the cap (955) is not the limit.
    const second = await resolve({ registry });
    expect(second).toMatchObject({ births: 3, deaths: 0, living: 48 });
    const summaries = await database.sql`select summary from year_results order by year`;
    expect(summaries.map((row) => row.summary.births.populationCap)).toEqual([1000, 1000]);
  });

  it("sends the dead to the back of the same queue, behind everyone already waiting", async () => {
    const alive = await lineages("alive", 40);
    await living(alive);
    const waiting = await lineages("waiting", 10);
    await enqueue(waiting, "2026-12-01T00:00:00Z");

    const registry = buildRegistry();
    registerStep(registry, "attrition", {
      name: "sickness",
      run: (state) =>
        killCharacters(
          state,
          state.characters.slice(0, 2).map((entry) => entry.id),
          "sickness",
        ),
    });
    const resolvedAt = clock;
    await resolve({ registry });

    // 40 living: two born from the front. The two dead join at the back.
    const rows = await queue();
    expect(rows.map((row) => Number(row.lineage_id))).toEqual([
      ...waiting.slice(2),
      alive[0],
      alive[1],
    ]);
    // Their place is from the moment they died, not from any earlier wait.
    for (const row of rows.slice(-2)) {
      expect(new Date(row.joined_at).toISOString()).toBe(resolvedAt.toISOString());
    }
    // One list: a new sign-up and a dead player are rows of the same table.
    const tables = await database.sql`
      select table_name from information_schema.tables
      where table_schema = 'public' and table_name like '%queue%'
    `;
    expect(tables.map((row) => row.table_name)).toEqual(["queue_entries"]);
  });

  it("lets a dead player be born again when their turn comes", async () => {
    const [first, second] = await lineages("alive", 2);
    await living([first!, second!]);
    const registry = buildRegistry();
    registerStep(registry, "attrition", {
      name: "accident",
      run: (state) =>
        state.world.year === YEAR
          ? killCharacters(state, [state.characters[0]!.id], "accident")
          : state,
    });

    await resolve({ registry });
    expect(await livingCount()).toBe(1);
    expect(await queueIds()).toEqual([first]);

    // One living: one birth a year, and the dead player is first in line.
    await resolve({ registry });
    expect(await livingCount()).toBe(2);
    expect(await queueIds()).toEqual([]);
    const lives = await database.sql`
      select born_year, died_year from characters where lineage_id = ${first!} order by id
    `;
    expect(lives).toEqual([
      { born_year: 1, died_year: YEAR },
      { born_year: YEAR + 1, died_year: null },
    ]);
  });

  it("refills a nearly extinct world to twenty at once, and starts an empty one with a band", async () => {
    await living(await lineages("alive", 3));
    await enqueue(await lineages("waiting", 30), "2026-12-01T00:00:00Z");
    // Below twenty, nobody waits: 17 born at once. Then 5% of the living, rounded up.
    expect(await resolve()).toMatchObject({ births: 17, living: 20 });
    expect(await resolve()).toMatchObject({ births: 1, living: 21 });
    expect(await resolve()).toMatchObject({ births: 2, living: 23 });

    // A brand-new world with nobody living: twenty at once, not one person.
    await database.sql`truncate actions, characters, queue_entries cascade`;
    await enqueue(await lineages("founder", 30), "2026-12-05T00:00:00Z");
    expect(await resolve()).toMatchObject({ births: 20, living: 20 });
    expect(await resolve()).toMatchObject({ births: 1, living: 21 });
  });

  it("lets a long queue in faster, with a baby boom in the first year of a new age", async () => {
    await publishRuleset(
      database.db,
      {
        ...RULES,
        risk: { ...RULESET_DEFAULTS.risk, sicknessBaseChance: 0 },
        cataclysm: { ...RULESET_DEFAULTS.cataclysm, dailyChance: 0 },
      },
      { notes: "with the queue boost" },
    );
    clearRulesetCache();
    // The world entered era 2 in the year just resolved.
    await database.sql`update worlds set era = 2 where id = ${worldId}`;
    await database.sql`
      insert into year_results (world_id, year, summary) values
        (${worldId}, ${YEAR - 2}, '{"era": 1}'),
        (${worldId}, ${YEAR - 1}, '{"era": 2}')
    `;
    await living(await lineages("alive", 200));
    await enqueue(await lineages("waiting", 500), "2026-12-01T00:00:00Z");

    // 10 from the rate and 50 from the queue, tripled: 180, held to the ceiling of
    // a quarter of the living, tripled: 150.
    expect(await resolve()).toMatchObject({ births: 150, living: 350 });
    const [summary] = await database.sql`select summary from year_results where year = ${YEAR}`;
    expect(summary!.summary.births).toMatchObject({ born: 150, newAge: true });

    // The boom lasts one year: then 18 from the rate and 35 from the queue.
    expect(await resolve()).toMatchObject({ births: 53, living: 403 });
  });

  describe("being born at once, between years", () => {
    const ruleset = () => ({
      ...RULES,
      risk: { ...RULESET_DEFAULTS.risk, sicknessBaseChance: 0 },
      cataclysm: { ...RULESET_DEFAULTS.cataclysm, dailyChance: 0 },
    });
    const born = (lineageId: number) =>
      bornNow(database.db, { lineageId, ruleset: ruleset(), now: clock });

    it("starts a newcomer playing this year while fewer than twenty live", async () => {
      await living(await lineages("alive", 3));
      const [newcomer] = await lineages("new", 1);
      await enqueue([newcomer!], "2026-12-09T12:00:00Z");

      expect(await born(newcomer!)).toMatchObject({ status: "born", year: YEAR });
      const [row] = await database.sql`
        select born_year, learn_from_year, gold, region_id from characters
        where lineage_id = ${newcomer!} and died_year is null
      `;
      // As if born at the last midnight: the same first turn and age as that night's births.
      expect(row).toMatchObject({
        born_year: YEAR - 1,
        learn_from_year: YEAR - 1 + 3,
        gold: 0,
        region_id: String(homelandId),
      });
      expect(await queueIds()).toEqual([]);
      const [lineage] = await database.sql`select lives from lineages where id = ${newcomer!}`;
      expect(lineage!.lives).toBe(1);

      // And they are simply one of the living when the year resolves.
      expect(await resolve()).toMatchObject({ living: 4 });
    });

    it("brings a dead player straight back while the world is small", async () => {
      const alive = await lineages("alive", 5);
      await living(alive);
      await resolve({
        registry: (() => {
          const steps = buildRegistry();
          registerStep(steps, "cataclysmAndWindfall", {
            name: "one death",
            run: (state) => killCharacters(state, [state.characters[0]!.id], "test"),
          });
          return steps;
        })(),
      });
      expect(await queueIds()).toEqual([alive[0]!]);
      expect(await born(alive[0]!)).toMatchObject({ status: "born" });
      expect(await livingCount()).toBe(5);
    });

    it("makes newcomers wait for the yearly births once twenty are living", async () => {
      await living(await lineages("alive", 20));
      const [newcomer] = await lineages("new", 1);
      await enqueue([newcomer!], "2026-12-09T12:00:00Z");
      expect(await born(newcomer!)).toEqual({ status: "closed" });
      expect(await queueIds()).toEqual([newcomer!]);
    });

    it("shuts the door for good once the world has had twenty alive: then recovery is slow", async () => {
      // This world once had 25 alive, and has fallen to 5.
      await database.sql`
        insert into year_results (world_id, year, summary)
        values (${worldId}, ${YEAR - 3}, '{"population": {"end": 25}}')
      `;
      await living(await lineages("alive", 5));
      const waiting = await lineages("waiting", 10);
      await enqueue(waiting, "2026-12-09T12:00:00Z");

      expect(await born(waiting[0]!)).toEqual({ status: "closed" });
      // Midnight: the slow rate as first designed, not a refill to twenty.
      expect(await resolve()).toMatchObject({ births: 1, living: 6 });
    });

    it("never lets two people take the last place under twenty", async () => {
      await living(await lineages("alive", 19));
      const [a, b] = await lineages("new", 2);
      await enqueue([a!, b!], "2026-12-09T12:00:00Z");
      const results = await Promise.all([born(a!), born(b!)]);
      expect(results.map((result) => result.status).sort()).toEqual(["born", "closed"]);
      expect(await livingCount()).toBe(20);
    });

    it("does nothing for someone not in the queue", async () => {
      const [someone] = await lineages("alive", 1);
      await living([someone!]);
      expect(await born(someone!)).toEqual({ status: "not_queued" });
      expect(await livingCount()).toBe(1);
    });
  });

  it("stores a projected birth year on every queue entry and recalculates it each year", async () => {
    await living(await lineages("alive", 100));
    await enqueue(await lineages("waiting", 20), "2026-12-01T00:00:00Z");
    // New entries have no estimate until a year resolves.
    expect((await queue()).every((row) => row.projected_birth_year === null)).toBe(true);

    await resolve();
    // 5 were born in year 10. 105 living: 6 next year (11), 6 in 12, 3 of the last 15 in 13.
    let projected = (await queue()).map((row) => row.projected_birth_year);
    expect(projected).toEqual([11, 11, 11, 11, 11, 11, 12, 12, 12, 12, 12, 12, 13, 13, 13]);
    const lastBefore = projected.at(-1)!;

    // A die-off: far fewer living, so fewer births a year, and the estimate moves later.
    const registry = buildRegistry();
    registerStep(registry, "attrition", {
      name: "plague",
      run: (state) =>
        killCharacters(
          state,
          state.characters.slice(0, 90).map((entry) => entry.id),
          "plague",
        ),
    });
    await resolve({ registry });
    const rows = await queue();
    projected = rows.map((row) => row.projected_birth_year);
    // 6 were born, 90 died and joined the back: 9 from before, then 90 dead.
    expect(rows).toHaveLength(99);
    expect(projected.every((value) => value !== null)).toBe(true);
    // Later in line is never earlier.
    for (let index = 1; index < projected.length; index++) {
      expect(projected[index]).toBeGreaterThanOrEqual(projected[index - 1]);
    }
    // The person who was last now expects to wait longer than they were told.
    expect(projected[8]).toBeGreaterThan(lastBefore);

    // And it moves earlier again as the population recovers and births are made.
    const waitingFor = projected[8]!;
    await resolve();
    const next = (await queue()).map((row) => row.projected_birth_year);
    expect(next[0]).toBe(year);
    expect(next.length).toBeLessThan(projected.length);
    expect(next[7]).toBeLessThanOrEqual(waitingFor);
  });
});
