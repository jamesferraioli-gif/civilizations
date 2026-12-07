import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

export type Sql = ReturnType<typeof postgres>;

export interface DbOptions {
  /** Maximum connections in the pool. */
  max?: number;
}

/** Opens a connection pool. The caller owns it and must call close(). */
export function createDb(databaseUrl: string, options: DbOptions = {}) {
  const sql = postgres(databaseUrl, {
    max: options.max ?? 10,
    connect_timeout: 5,
    onnotice: () => {},
  });
  return {
    db: drizzle(sql),
    sql,
    close: () => sql.end({ timeout: 5 }),
  };
}

/** True when the database answers a trivial query. Never throws. */
export async function checkConnection(sql: Sql): Promise<boolean> {
  try {
    await sql`select 1`;
    return true;
  } catch {
    return false;
  }
}
