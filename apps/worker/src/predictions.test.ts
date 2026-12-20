import { clearRulesetCache, publishRuleset, resolvePredictions } from "@civ/db";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import { RULESET_DEFAULTS, type Ruleset } from "@civ/rules";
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

describe.skipIf(!isLocalDatabase(databaseUrl))("guesses from the line, and foresight", () => {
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
  beforeAll(async () => {
    database = await createTestDatabase(databaseUrl!, "worker_predictions");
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

  const { perYearPrediction, perTenYearPrediction, capPerLife } = RULESET_DEFAULTS.foresight;
  /** Foresight is a share of the line; `places` of a line this long is that share. */
  const shareFor = (places: number, lineLength: number) => places / lineLength;

  /** Records a guess for a lineage in the line, as the API would. */
  async function guess(
    lineageId: number,
    kind: "die_off_this_year" | "era_advance_within_10",
    answer: boolean,
    madeIn = year,
  ) {
    await database.sql`
      insert into predictions (queue_entry_id, world_id, year, kind, answer)
      select id, world_id, ${madeIn}, ${kind}, ${answer}
      from queue_entries where lineage_id = ${lineageId}
    `;
  }
  const guesses = () =>
    database.sql`
      select q.lineage_id, p.year, p.kind, p.answer, p.resolved, p.correct
      from predictions p join queue_entries q on q.id = p.queue_entry_id
      order by p.id
    `;
  const foresight = async (lineageId: number) =>
    Number(
      (await database.sql`select foresight from queue_entries where lineage_id = ${lineageId}`)[0]
        ?.foresight,
    );
  /** Settles guesses for a year as the tick does, without running the year. */
  const settle = (forYear: number) =>
    database.db.transaction((tx) =>
      resolvePredictions(tx, { worldId, year: forYear, ruleset: RULESET_DEFAULTS }),
    );
  async function chronicle(forYear: number, kind: "die_off" | "era_change") {
    await database.sql`
      insert into chronicle_entries (world_id, year, kind, event_ref, text, data)
      values (${worldId}, ${forYear}, ${kind}, ${kind === "die_off" ? "attrition" : "era"}, 'x',
        '{}'::jsonb)
    `;
  }
  it("settles a guess about the year when that year resolves, and pays foresight for a right one", async () => {
    await living(await lineages("alive", 20));
    const [right, wrong, silent] = await lineages("waiting", 3);
    await enqueue([right!, wrong!, silent!], "2026-12-01T00:00:00Z");
    await database.sql`update queue_entries set joined_at = joined_at + interval '10 years'`;
    await guess(right!, "die_off_this_year", false);
    await guess(wrong!, "die_off_this_year", true);

    // Nothing in this world's rules can cause a die-off: "no" is right.
    await settle(YEAR);

    expect(await guesses()).toEqual([
      expect.objectContaining({ lineage_id: String(right), resolved: true, correct: true }),
      expect.objectContaining({ lineage_id: String(wrong), resolved: true, correct: false }),
    ]);
    expect(await foresight(right!)).toBeCloseTo(perYearPrediction);
    expect(await foresight(wrong!)).toBe(0);
    expect(await foresight(silent!)).toBe(0);
  });

  it("settles it inside the year's own run", async () => {
    await living(await lineages("alive", 100));
    const waiting = await lineages("waiting", 20);
    await enqueue(waiting, "2026-12-01T00:00:00Z");
    // The last in line: five are born this year, and this one is not among them.
    const last = waiting[19]!;
    await guess(last, "die_off_this_year", false);

    await resolve();

    expect(await guesses()).toEqual([
      expect.objectContaining({ year: YEAR, resolved: true, correct: true }),
    ]);
    expect(await foresight(last)).toBeCloseTo(perYearPrediction);
  });

  it("counts a die-off as one when the chronicle records it", async () => {
    const [yes, no] = await lineages("waiting", 2);
    await enqueue([yes!, no!], "2026-12-01T00:00:00Z");
    await guess(yes!, "die_off_this_year", true);
    await guess(no!, "die_off_this_year", false);
    await chronicle(YEAR, "die_off");

    await settle(YEAR);

    expect((await guesses()).map((row) => row.correct)).toEqual([true, false]);
  });

  it("leaves a guess about the years ahead open until the era advances or its last year passes", async () => {
    const [yes, no] = await lineages("waiting", 2);
    await enqueue([yes!, no!], "2026-12-01T00:00:00Z");
    await guess(yes!, "era_advance_within_10", true);
    await guess(no!, "era_advance_within_10", false);

    for (let at = YEAR; at < YEAR + 4; at++) await settle(at);
    expect((await guesses()).map((row) => row.resolved)).toEqual([false, false]);
    expect(await foresight(yes!)).toBe(0);

    // The era advances in the fifth year: settled at once.
    await chronicle(YEAR + 4, "era_change");
    await settle(YEAR + 4);
    expect((await guesses()).map((row) => [row.resolved, row.correct])).toEqual([
      [true, true],
      [true, false],
    ]);
    expect(await foresight(yes!)).toBeCloseTo(perTenYearPrediction);
    expect(await foresight(no!)).toBe(0);
  });

  it("settles a guess about the years ahead when ten years pass with no advance", async () => {
    const [yes, no] = await lineages("waiting", 2);
    await enqueue([yes!, no!], "2026-12-01T00:00:00Z");
    await guess(yes!, "era_advance_within_10", true);
    await guess(no!, "era_advance_within_10", false);

    await settle(YEAR + 8);
    expect((await guesses()).every((row) => !row.resolved)).toBe(true);
    await settle(YEAR + 9);
    expect((await guesses()).map((row) => row.correct)).toEqual([false, true]);
    expect(await foresight(no!)).toBeCloseTo(perTenYearPrediction);
  });

  it("never lets one wait hold more foresight than the cap", async () => {
    const [waiting] = await lineages("waiting", 1);
    await enqueue([waiting!], "2026-12-01T00:00:00Z");
    // One right guess short of all the line one wait may gain.
    await database.sql`update queue_entries set foresight = ${capPerLife - perYearPrediction}`;
    await guess(waiting!, "era_advance_within_10", false, YEAR - 9);
    await guess(waiting!, "die_off_this_year", false);

    await settle(YEAR);

    expect((await guesses()).map((row) => row.correct)).toEqual([true, true]);
    expect(await foresight(waiting!)).toBe(capPerLife);
  });

  it("adds nothing when the same year is settled again", async () => {
    const [waiting] = await lineages("waiting", 1);
    await enqueue([waiting!], "2026-12-01T00:00:00Z");
    await guess(waiting!, "die_off_this_year", false);

    expect(await settle(YEAR)).toEqual({ resolved: 1, correct: 1 });
    expect(await settle(YEAR)).toEqual({ resolved: 0, correct: 0 });
    expect(await foresight(waiting!)).toBeCloseTo(perYearPrediction);
    expect(await guesses()).toHaveLength(1);
  });

  it("changes no world, character or region row, whatever is guessed", async () => {
    await living(await lineages("alive", 20));
    const waiting = await lineages("waiting", 4);
    await enqueue(waiting, "2026-12-01T00:00:00Z");
    const snapshot = async () =>
      JSON.stringify([
        await database.sql`select * from worlds order by id`,
        await database.sql`select * from characters order by id`,
        await database.sql`select * from regions order by id`,
      ]);
    const before = await snapshot();

    await guess(waiting[0]!, "die_off_this_year", false);
    await guess(waiting[1]!, "die_off_this_year", true);
    await guess(waiting[2]!, "era_advance_within_10", true);
    await guess(waiting[3]!, "era_advance_within_10", false, YEAR - 9);
    await settle(YEAR);

    expect(await foresight(waiting[0]!)).toBeCloseTo(perYearPrediction);
    expect(await snapshot()).toBe(before);
  });

  it("is strictly first in, first out when nobody holds foresight", async () => {
    await living(await lineages("alive", 60));
    const waiting = await lineages("waiting", 8);
    await enqueue(waiting, "2026-12-01T00:00:00Z");

    await resolve();

    const born = await database.sql`
      select lineage_id from characters where born_year = ${YEAR} order by id
    `;
    expect(born.map((row) => Number(row.lineage_id))).toEqual(waiting.slice(0, 3));
    expect(await queueIds()).toEqual(waiting.slice(3));
  });

  it("moves a holder up the line by their share of it, and no further than the front", async () => {
    await living(await lineages("alive", 60));
    const waiting = await lineages("waiting", 8);
    await enqueue(waiting, "2026-12-01T00:00:00Z");
    // Three quarters of a line of eight is six places: the last passes six people.
    await database.sql`
      update queue_entries set foresight = ${shareFor(6, waiting.length)}
      where lineage_id = ${waiting[7]!}
    `;

    // 60 living: three births.
    await resolve();

    const born = await database.sql`
      select lineage_id from characters where born_year = ${YEAR} order by id
    `;
    expect(born.map((row) => Number(row.lineage_id))).toEqual([waiting[0], waiting[7], waiting[1]]);
    expect(await queueIds()).toEqual(waiting.slice(2, 7));
  });

  it("works out projected birth years again each year, in the order foresight gives", async () => {
    await living(await lineages("alive", 100));
    const waiting = await lineages("waiting", 20);
    await enqueue(waiting, "2026-12-01T00:00:00Z");
    await resolve();
    const projected = async () =>
      new Map(
        (await queue()).map((row) => [Number(row.lineage_id), row.projected_birth_year as number]),
      );
    // Five were born. Of the fifteen left, the last two are due in the same, latest year.
    const last = waiting[19]!;
    const beforeLast = waiting[18]!;
    const first = await projected();
    expect(first.get(last)).toBe(first.get(beforeLast));
    expect(first.get(last)).toBe(Math.max(...first.values()));

    // Fifteen are still waiting; a third of the line is five places, past the one before.
    await database.sql`
      update queue_entries set foresight = ${shareFor(5, 15)} where lineage_id = ${last}
    `;
    await resolve();

    const second = await projected();
    expect(second.has(last)).toBe(true);
    expect(second.get(last)!).toBeLessThan(second.get(beforeLast)!);
  });
});
