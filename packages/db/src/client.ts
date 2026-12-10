import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export type Sql = ReturnType<typeof postgres>;

export interface DbOptions {
  /** Maximum connections in the pool. */
  max?: number;
}

/**
 * Opens a connection pool. The caller owns it and must call close().
 *
 * `db` is the typed query layer: every table in schema.ts, with column types
 * inferred from the schema. `sql` is the raw client for the rare query that
 * needs it.
 */
export function createDb(databaseUrl: string, options: DbOptions = {}) {
  const sql = postgres(databaseUrl, {
    max: options.max ?? 10,
    connect_timeout: 5,
    onnotice: () => {},
  });
  return {
    db: drizzle(sql, { schema }),
    sql,
    close: () => sql.end({ timeout: 5 }),
  };
}

/** The typed query layer returned by createDb. */
export type Database = ReturnType<typeof createDb>["db"];

/** An open transaction on the typed query layer. */
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** Anything a query can run on: the pool, or an open transaction. */
export type Executor = Database | Transaction;

/** True when the database answers a trivial query. Never throws. */
export async function checkConnection(sql: Sql): Promise<boolean> {
  try {
    await sql`select 1`;
    return true;
  } catch {
    return false;
  }
}
