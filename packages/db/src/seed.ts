import { drizzle } from "drizzle-orm/postgres-js";
import { runDbCommand } from "./cli";
import * as schema from "./schema";
import { seedFirstWorld } from "./seed-data";

// Creates the first world if the database has none. Safe to run on every deploy.
runDbCommand("db.seed", async ({ sql }) => {
  return seedFirstWorld(drizzle(sql, { schema }));
});
