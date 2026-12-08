import { runDbCommand } from "./cli";
import { rollbackLatest } from "./migrations";

// Undoes the latest applied migration. For local and staging databases only:
// production migrations are forward-only and are fixed with a new migration.
runDbCommand("db.rollback", async ({ env, sql }) => {
  if (env.appEnv === "production") {
    throw new Error("db:rollback is disabled in production. Fix forward with a new migration.");
  }
  const tag = await rollbackLatest(sql);
  return { rolledBack: tag, note: tag ? undefined : "no applied migrations" };
});
