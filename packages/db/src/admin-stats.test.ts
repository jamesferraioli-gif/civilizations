import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadAdminStats } from "./admin-stats";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "./testing";

const databaseUrl = process.env.DATABASE_URL;
const NOW = new Date("2026-12-18T12:00:00Z");
const YEAR = 10;

describe.skipIf(!isLocalDatabase(databaseUrl))("the admin's numbers", () => {
  let database: TestDatabase;
  let worldId: number;
  let regionId: number;

  beforeAll(async () => {
    database = await createTestDatabase(databaseUrl!, "db_admin_stats");
  });
  afterAll(async () => {
    await database.destroy();
  });
  beforeEach(async () => {
    await database.truncateAll();
    const [world] = await database.sql`
      insert into worlds (number, seed, current_year, era, stability, knowledge)
      values (3, 42, ${YEAR}, 2, 61.6, 14) returning id
    `;
    worldId = Number(world!.id);
    const [region] = await database.sql`
      insert into regions (world_id, name, terrain, capacity, discovered)
      values (${worldId}, 'Homeland', 'river_valley', 150, true) returning id
    `;
    regionId = Number(region!.id);
  });

  /** An account; with a name, a lineage too. Returns the lineage id (or null). */
  async function account(
    email: string,
    options: { name?: string; bot?: boolean; created?: string; emails?: boolean } = {},
  ) {
    const [user] = await database.sql`
      insert into users (email, created_at, reminder_opt_in)
      values (${email}, ${options.created ?? "2026-11-01T00:00:00Z"}, ${options.emails ?? true})
      returning id
    `;
    if (!options.name) return null;
    const [lineage] = await database.sql`
      insert into lineages (user_id, name, is_bot)
      values (${user!.id}, ${options.name}, ${options.bot ?? false}) returning id
    `;
    return Number(lineage!.id);
  }
  /** A life. `acted` lists the years they chose an action in. */
  async function life(
    lineageId: number,
    born: number,
    options: { died?: number; missed?: number; acted?: number[] } = {},
  ) {
    const [character] = await database.sql`
      insert into characters
        (lineage_id, world_id, region_id, born_year, died_year, cause_of_death, missed_turns)
      values (${lineageId}, ${worldId}, ${regionId}, ${born}, ${options.died ?? null},
        ${options.died ? "old_age" : null}, ${options.missed ?? 0})
      returning id
    `;
    for (const year of options.acted ?? []) {
      await database.sql`
        insert into actions (character_id, year, action_type) values (${character!.id}, ${year}, 'work')
      `;
    }
  }
  const waits = (lineageId: number) =>
    database.sql`insert into queue_entries (lineage_id, world_id) values (${lineageId}, ${worldId})`;

  it("is all zeros, and says there is no world, on an empty database", async () => {
    await database.truncateAll();
    const stats = await loadAdminStats(database.db, NOW);
    expect(stats.world).toBeNull();
    expect(stats.humans).toMatchObject({ accounts: 0, named: 0, living: 0, waiting: 0 });
    expect(stats.bots).toEqual({ active: 0, living: 0, waiting: 0, retired: 0 });
    expect(stats.turns).toEqual({
      thisYear: null,
      recent: [],
      idle: { one: 0, three: 0, seven: 0 },
    });
    expect(stats.emails).toBeNull();
  });

  it("counts people and computer-run lineages apart, wherever they are", async () => {
    await life((await account("a@example.com", { name: "Ash" }))!, 1);
    await life((await account("b@example.com", { name: "Birch", emails: false }))!, 2);
    await waits(
      (await account("c@example.com", { name: "Cedar", created: "2026-12-18T06:00:00Z" }))!,
    );
    await account("d@example.com", { created: "2026-12-14T00:00:00Z" });
    await database.sql`
      insert into users (email, deleted_at) values (null, now())
    `;
    await life((await account("bot1@bots.invalid", { name: "Marlowe", bot: true }))!, 1);
    await waits((await account("bot2@bots.invalid", { name: "Oakwood", bot: true }))!);
    const gone = (await account("bot3@bots.invalid", { name: "Thorne", bot: true }))!;
    await database.sql`update lineages set retired_at = now() where id = ${gone}`;

    const stats = await loadAdminStats(database.db, NOW);
    expect(stats.humans).toEqual({
      accounts: 4,
      named: 3,
      living: 2,
      waiting: 1,
      unnamed: 1,
      newLastDay: 1,
      newLastWeek: 2,
      deleted: 1,
      emailsOff: 1,
    });
    expect(stats.bots).toEqual({ active: 2, living: 1, waiting: 1, retired: 1 });
    expect(stats.world).toMatchObject({ number: 3, year: YEAR, era: 2, stability: 62, living: 3 });
  });

  it("counts a turn as skipped when a living person chose nothing, and never counts the computer-run", async () => {
    // Chose in years 8 and 9, and already this year.
    await life((await account("a@example.com", { name: "Ash" }))!, 1, { acted: [8, 9, 10] });
    // Chose in 8 only: skipped 9, and nothing yet this year.
    await life((await account("b@example.com", { name: "Birch" }))!, 1, { acted: [8], missed: 1 });
    // Born in year 9, never chose.
    await life((await account("c@example.com", { name: "Cedar" }))!, 9, { missed: 3 });
    // Died in year 8, having chosen that year: counts for 8 and no later.
    await life((await account("d@example.com", { name: "Dale" }))!, 1, { died: 8, acted: [8] });
    // Computer-run, with an action every year: in none of these numbers.
    await life((await account("bot@bots.invalid", { name: "Marlowe", bot: true }))!, 1, {
      acted: [8, 9, 10],
      missed: 9,
    });

    const { turns } = await loadAdminStats(database.db, NOW);
    expect(turns.thisYear).toEqual({ year: 10, eligible: 3, submitted: 1 });
    expect(turns.recent.slice(0, 2)).toEqual([
      { year: 9, eligible: 3, submitted: 1, skipped: 2 },
      { year: 8, eligible: 3, submitted: 3, skipped: 0 },
    ]);
    // Seven resolved years back, newest first, and never before year 1.
    expect(turns.recent.map((row) => row.year)).toEqual([9, 8, 7, 6, 5, 4, 3]);
    expect(turns.idle).toEqual({ one: 2, three: 1, seven: 0 });
  });

  it("reports the last resolved year and this year's emails", async () => {
    const ash = (await account("a@example.com", { name: "Ash" }))!;
    await life(ash, 1);
    await database.sql`
      insert into year_results (world_id, year, summary, resolved_at)
      values (${worldId}, 9, '{"population":{"births":4,"deaths":2}}'::jsonb,
        '2026-12-18T00:00:05Z')
    `;
    const [user] = await database.sql`select user_id from lineages where id = ${ash}`;
    const [other] =
      await database.sql`insert into users (email) values ('z@example.com') returning id`;
    await database.sql`
      insert into turn_emails (user_id, world_id, year, token_hash, status)
      values (${user!.user_id}, ${worldId}, ${YEAR}, 'h1', 'sent'),
             (${other!.id}, ${worldId}, ${YEAR}, 'h2', 'failed'),
             (${other!.id}, ${worldId}, 9, 'h3', 'sent')
    `;
    const stats = await loadAdminStats(database.db, NOW);
    expect(stats.world).toMatchObject({
      lastResolvedAt: "2026-12-18T00:00:05.000Z",
      lastYear: { year: 9, births: 4, deaths: 2 },
    });
    expect(stats.emails).toEqual({ year: YEAR, sent: 1, failed: 1, pending: 0 });
  });

  it("lists people's names the filter would refuse today, and nothing about anyone's email", async () => {
    await account("a@example.com", { name: "Big Ass" });
    await account("b@example.com", { name: "Cassidy" });
    await account("bot@bots.invalid", { name: "Sh1t", bot: true });
    const stats = await loadAdminStats(database.db, NOW);
    expect(stats.flaggedNames).toEqual(["Big Ass"]);
    expect(JSON.stringify(stats)).not.toMatch(/@/);
  });

  it("lists open reports by lineage, most reported first, with the latest reasons and no reporter", async () => {
    const rude = await account("a@example.com", { name: "Rudename" });
    const mild = await account("b@example.com", { name: "Mild" });
    await account("c@example.com", { name: "Reporter" });
    const report = (lineageId: number, email: string, reason: string, status = "open") =>
      database.sql`
        insert into lineage_reports (reporter_user_id, lineage_id, reason, status)
        select id, ${lineageId}, ${reason}, ${status} from users where email = ${email}
      `;
    await report(rude!, "b@example.com", "Rude");
    await report(rude!, "c@example.com", "Very rude");
    await report(mild!, "c@example.com", "Not sure");
    await report(mild!, "a@example.com", "Dealt with already", "dismissed");

    const { reports } = await loadAdminStats(database.db, NOW);
    expect(reports.open).toBe(3);
    expect(reports.lineages).toEqual([
      { name: "Rudename", reports: 2, reasons: expect.arrayContaining(["Rude", "Very rude"]) },
      { name: "Mild", reports: 1, reasons: ["Not sure"] },
    ]);
    expect(JSON.stringify(reports)).not.toMatch(/@|Reporter/);
  });
});
