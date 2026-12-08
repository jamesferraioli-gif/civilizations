import { runDbCommand } from "./cli";
import { applyMigrations } from "./migrations";

// Applies pending migrations. Runs as the pre-deploy step on the API service.
runDbCommand("db.migrate", async ({ sql }) => {
  await applyMigrations(sql);
  return {};
});
