import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Sql, createDb } from "./client";
import { applyMigrations, rollbackLatest } from "./migrations";

// Needs a live Postgres. Runs in CI and locally whenever DATABASE_URL is set.
describe.skipIf(!process.env.DATABASE_URL)("migrations", () => {
  // A private bookkeeping schema and a throwaway folder, so this test never
  // touches the real migrations or their record.
  const schema = "civ_test_migrations";
  const widgets = "civ_test_widgets";
  const gadgets = "civ_test_gadgets";
  let folder: string;
  let sql: Sql;
  let close: () => Promise<void>;

  const options = () => ({ migrationsFolder: folder, migrationsSchema: schema });

  const tableExists = async (name: string) => {
    const [row] = await sql`select to_regclass(${name}) as name`;
    return row?.name !== null;
  };

  const appliedCount = async () => {
    const [row] = await sql`
      select count(*)::int as count from ${sql(schema)}.${sql("__drizzle_migrations")}
    `;
    return row?.count as number;
  };

  const cleanUp = async () => {
    await sql.unsafe(`
      drop table if exists "${widgets}";
      drop table if exists "${gadgets}";
      drop schema if exists "${schema}" cascade;
    `);
  };

  beforeAll(async () => {
    ({ sql, close } = createDb(process.env.DATABASE_URL!, { max: 1 }));
    await cleanUp();

    folder = mkdtempSync(join(tmpdir(), "civ-migrations-"));
    mkdirSync(join(folder, "meta"));
    const entry = (idx: number, when: number, tag: string) => ({
      idx,
      version: "7",
      when,
      tag,
      breakpoints: true,
    });
    writeFileSync(
      join(folder, "meta", "_journal.json"),
      JSON.stringify({
        version: "7",
        dialect: "postgresql",
        entries: [entry(0, 1765000000000, "0000_widgets"), entry(1, 1765000001000, "0001_gadgets")],
      }),
    );
    writeFileSync(
      join(folder, "0000_widgets.sql"),
      `CREATE TABLE "${widgets}" ("id" integer PRIMARY KEY);`,
    );
    writeFileSync(join(folder, "0000_widgets.down.sql"), `DROP TABLE "${widgets}";`);
    // The second migration deliberately has no down file.
    writeFileSync(
      join(folder, "0001_gadgets.sql"),
      `CREATE TABLE "${gadgets}" ("id" integer PRIMARY KEY);`,
    );
  });

  afterAll(async () => {
    await cleanUp();
    await close();
    rmSync(folder, { recursive: true, force: true });
  });

  it("returns null when no migration has ever been applied", async () => {
    expect(await rollbackLatest(sql, options())).toBeNull();
  });

  it("creates the bookkeeping table and applies each migration once", async () => {
    await applyMigrations(sql, options());
    expect(await tableExists(`"${schema}"."__drizzle_migrations"`)).toBe(true);
    expect(await tableExists(widgets)).toBe(true);
    expect(await tableExists(gadgets)).toBe(true);
    expect(await appliedCount()).toBe(2);

    await applyMigrations(sql, options());
    expect(await appliedCount()).toBe(2);
  });

  it("refuses to roll back a migration with no down file, and changes nothing", async () => {
    await expect(rollbackLatest(sql, options())).rejects.toThrowError(/0001_gadgets\.down\.sql/);
    expect(await tableExists(gadgets)).toBe(true);
    expect(await appliedCount()).toBe(2);
  });

  it("undoes the latest migration and removes its bookkeeping row", async () => {
    writeFileSync(join(folder, "0001_gadgets.down.sql"), `DROP TABLE "${gadgets}";`);

    expect(await rollbackLatest(sql, options())).toBe("0001_gadgets");
    expect(await tableExists(gadgets)).toBe(false);
    expect(await tableExists(widgets)).toBe(true);
    expect(await appliedCount()).toBe(1);

    expect(await rollbackLatest(sql, options())).toBe("0000_widgets");
    expect(await tableExists(widgets)).toBe(false);
    expect(await appliedCount()).toBe(0);

    expect(await rollbackLatest(sql, options())).toBeNull();
  });

  it("re-applies a rolled-back migration", async () => {
    await applyMigrations(sql, options());
    expect(await tableExists(widgets)).toBe(true);
    expect(await appliedCount()).toBe(2);
  });

  it("stops on a failing migration and leaves the database as it was", async () => {
    // A release whose migration fails must not half-apply: the pre-deploy step
    // exits non-zero, Render stops the release, and the previous version keeps
    // serving against an unchanged database.
    const broken = "civ_test_broken";
    const journal = join(folder, "meta", "_journal.json");
    const before = JSON.parse(readFileSync(journal, "utf8"));
    writeFileSync(
      journal,
      JSON.stringify({
        ...before,
        entries: [
          ...before.entries,
          { idx: 2, version: "7", when: 1765000002000, tag: "0002_broken", breakpoints: true },
        ],
      }),
    );
    writeFileSync(
      join(folder, "0002_broken.sql"),
      `CREATE TABLE "${broken}" ("id" integer PRIMARY KEY);\n--> statement-breakpoint\nALTER TABLE "no_such_table" ADD COLUMN "x" integer;`,
    );
    try {
      await expect(applyMigrations(sql, options())).rejects.toThrow();
      expect(await tableExists(broken)).toBe(false);
      expect(await appliedCount()).toBe(2);
    } finally {
      writeFileSync(journal, JSON.stringify(before));
      await sql.unsafe(`drop table if exists "${broken}"`);
    }
  });
});
