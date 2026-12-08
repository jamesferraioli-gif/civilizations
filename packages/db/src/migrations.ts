import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { Sql } from "./client";

// Resolves to packages/db/migrations from both src/ (tsx) and dist/ (bundled).
export const MIGRATIONS_FOLDER = fileURLToPath(new URL("../migrations", import.meta.url));

/** Where Drizzle keeps its record of applied migrations. */
export const MIGRATIONS_SCHEMA = "drizzle";
export const MIGRATIONS_TABLE = "__drizzle_migrations";

export interface MigrationOptions {
  migrationsFolder?: string;
  migrationsSchema?: string;
  migrationsTable?: string;
}

interface JournalEntry {
  idx: number;
  when: number;
  tag: string;
}

function resolve(options: MigrationOptions) {
  return {
    folder: options.migrationsFolder ?? MIGRATIONS_FOLDER,
    schema: options.migrationsSchema ?? MIGRATIONS_SCHEMA,
    table: options.migrationsTable ?? MIGRATIONS_TABLE,
  };
}

/** Applies every migration that has not run yet. Safe to run repeatedly. */
export async function applyMigrations(sql: Sql, options: MigrationOptions = {}): Promise<void> {
  const { folder, schema, table } = resolve(options);
  await migrate(drizzle(sql), {
    migrationsFolder: folder,
    migrationsSchema: schema,
    migrationsTable: table,
  });
}

/**
 * Undoes the most recently applied migration and removes its bookkeeping row,
 * in one transaction. Returns the migration's tag, or null when nothing is applied.
 *
 * Drizzle writes only the forward file, `<tag>.sql`. A migration can be rolled back
 * only if its author also wrote `<tag>.down.sql` beside it.
 */
export async function rollbackLatest(
  sql: Sql,
  options: MigrationOptions = {},
): Promise<string | null> {
  const { folder, schema, table } = resolve(options);

  const [exists] = await sql`select to_regclass(${`"${schema}"."${table}"`}) as name`;
  if (!exists?.name) return null;

  const [latest] = await sql`
    select id, created_at from ${sql(schema)}.${sql(table)}
    order by created_at desc limit 1
  `;
  if (!latest) return null;

  const journal = JSON.parse(readFileSync(join(folder, "meta", "_journal.json"), "utf8")) as {
    entries: JournalEntry[];
  };
  const entry = journal.entries.find((candidate) => candidate.when === Number(latest.created_at));
  if (!entry) {
    throw new Error(
      "The latest applied migration is not in this repository's journal. " +
        "The database is ahead of this checkout, so nothing was rolled back.",
    );
  }

  const downFile = join(folder, `${entry.tag}.down.sql`);
  if (!existsSync(downFile)) {
    throw new Error(
      `Migration ${entry.tag} has no down file. Create ${entry.tag}.down.sql beside ` +
        `${entry.tag}.sql with the SQL that undoes it. Nothing was rolled back.`,
    );
  }
  const downSql = readFileSync(downFile, "utf8");

  await sql.begin(async (transaction) => {
    await transaction.unsafe(downSql);
    await transaction`delete from ${sql(schema)}.${sql(table)} where id = ${latest.id}`;
  });
  return entry.tag;
}

/** Drops everything in the database, including migration bookkeeping, then migrates. */
export async function resetDatabase(sql: Sql, options: MigrationOptions = {}): Promise<void> {
  const { schema } = resolve(options);
  await sql.unsafe(`
    drop schema if exists "${schema}" cascade;
    drop schema if exists public cascade;
    create schema public;
  `);
  await applyMigrations(sql, options);
}
