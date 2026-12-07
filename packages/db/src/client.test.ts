import { describe, expect, it } from "vitest";
import { checkConnection, createDb } from "./client";

describe("checkConnection", () => {
  it("returns false, without throwing, when the database is unreachable", async () => {
    const { sql, close } = createDb("postgres://nobody:nothing@127.0.0.1:1/none", { max: 1 });
    expect(await checkConnection(sql)).toBe(false);
    await close();
  });

  // Runs in CI and locally when a database is available.
  it.skipIf(!process.env.DATABASE_URL)("returns true against a live database", async () => {
    const { sql, close } = createDb(process.env.DATABASE_URL!, { max: 1 });
    expect(await checkConnection(sql)).toBe(true);
    await close();
  });
});
