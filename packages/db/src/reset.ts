import { runDbCommand } from "./cli";
import { resetDatabase } from "./migrations";

// Drops everything in the database and re-applies all migrations.
// Never runs in production. On staging it needs an explicit flag, because a
// reset there wipes the playtest world.
runDbCommand("db.reset", async ({ env, sql, args }) => {
  if (env.appEnv === "production") {
    throw new Error("db:reset is disabled in production.");
  }
  if (env.appEnv === "staging" && !args.includes("--confirm-staging")) {
    throw new Error("db:reset on staging wipes all staging data. Pass --confirm-staging to run.");
  }
  await resetDatabase(sql);
  return {};
});
