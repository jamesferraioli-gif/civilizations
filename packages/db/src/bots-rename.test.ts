import { lineageNameProblems } from "@civ/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { renameOffensiveBots } from "./bots";
import { seedFirstWorld } from "./seed-data";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "./testing";

const databaseUrl = process.env.DATABASE_URL;

describe.skipIf(!isLocalDatabase(databaseUrl))("renaming computer-run lineages", () => {
  let database: TestDatabase;

  beforeAll(async () => {
    database = await createTestDatabase(databaseUrl!, "db_bot_rename");
  });
  beforeEach(async () => {
    await database.truncateAll();
  });
  afterAll(async () => {
    await database.destroy();
  });

  async function lineage(name: string, isBot: boolean) {
    const [user] = await database.sql`
      insert into users (email) values (${`${name.replace(/\W/g, "")}@example.com`}) returning id
    `;
    await database.sql`
      insert into lineages (user_id, name, is_bot) values (${user!.id}, ${name}, ${isBot})
    `;
  }
  const names = async () =>
    (await database.sql`select name, is_bot from lineages order by id`).map((row) => ({
      name: row.name as string,
      bot: row.is_bot as boolean,
    }));

  it("renames only computer-run lineages the filter refuses, and leaves everyone else alone", async () => {
    await lineage("Pornidor", true);
    await lineage("Oakwood", true);
    await lineage("Big Ass", false);
    await lineage("Marlowe", false);

    expect(await renameOffensiveBots(database.db)).toBe(1);
    const after = await names();
    expect(after[0]!.name).not.toBe("Pornidor");
    expect(lineageNameProblems(after[0]!.name)).toEqual([]);
    expect(after.slice(1).map((row) => row.name)).toEqual(["Oakwood", "Big Ass", "Marlowe"]);
    expect(new Set(after.map((row) => row.name.toLowerCase())).size).toBe(4);

    // Nothing left to do the second time.
    expect(await renameOffensiveBots(database.db)).toBe(0);
    expect(await names()).toEqual(after);
  });

  it("runs as part of every deploy's seed step", async () => {
    await seedFirstWorld(database.db);
    await lineage("Pornidor", true);
    await seedFirstWorld(database.db);
    expect((await names())[0]!.name).not.toBe("Pornidor");
  });
});
