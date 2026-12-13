import postgres from "postgres";
import { type Database, type Sql, createDb } from "./client";
import { seedCatalogues } from "./catalogue";
import { applyMigrations } from "./migrations";

/**
 * Test support: a private, freshly migrated database for one test file.
 *
 * Each package's tests get their own database, named after the main one with a
 * suffix, so tests in different packages can run at the same time without
 * rebuilding each other's tables. Only ever used against a local Postgres.
 */

/** True when the URL points at a local Postgres: CI's service or Docker Compose. */
export function isLocalDatabase(databaseUrl: string | undefined): databaseUrl is string {
  return !!databaseUrl && ["localhost", "127.0.0.1"].includes(new URL(databaseUrl).hostname);
}

export interface TestDatabase {
  db: Database;
  sql: Sql;
  /** Connection string of this test database, for opening a second connection. */
  url: string;
  /** Empties every table, keeping the schema. Call between tests. */
  truncateAll: () => Promise<void>;
  /** Closes the connection and drops the database. */
  destroy: () => Promise<void>;
}

export async function createTestDatabase(
  baseDatabaseUrl: string,
  suffix: string,
  /** `connections` above 1 lets a test run requests truly at the same time. */
  options: { connections?: number } = {},
): Promise<TestDatabase> {
  if (!isLocalDatabase(baseDatabaseUrl)) {
    throw new Error("Test databases are only created on a local Postgres.");
  }
  if (!/^[a-z0-9_]+$/.test(suffix))
    throw new Error("suffix must be lowercase letters, digits or _");

  const url = new URL(baseDatabaseUrl);
  const name = `${url.pathname.slice(1)}_${suffix}`;

  const admin = postgres(baseDatabaseUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`drop database if exists "${name}" with (force)`);
  await admin.unsafe(`create database "${name}"`);

  url.pathname = `/${name}`;
  const { db, sql, close } = createDb(url.toString(), { max: options.connections ?? 1 });
  await applyMigrations(sql);
  // The skill and goal catalogues are part of every working database.
  await seedCatalogues(db);

  return {
    db,
    sql,
    url: url.toString(),
    truncateAll: async () => {
      const tables = await sql<{ tablename: string }[]>`
        select tablename from pg_tables where schemaname = 'public'
      `;
      if (tables.length === 0) return;
      const list = tables.map((table) => `"${table.tablename}"`).join(", ");
      await sql.unsafe(`truncate ${list} restart identity cascade`);
      await seedCatalogues(db);
    },
    destroy: async () => {
      await close();
      await admin.unsafe(`drop database if exists "${name}" with (force)`);
      await admin.end({ timeout: 5 });
    },
  };
}
