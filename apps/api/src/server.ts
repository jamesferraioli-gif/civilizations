import { loadEnv } from "@civ/config";
import { checkConnection, createDb, getActiveRuleset } from "@civ/db";
import { buildApp } from "./app";

const env = loadEnv();
const { db, sql, close } = createDb(env.databaseUrl);

const app = buildApp({
  commit: env.gitCommit,
  checkDatabase: () => checkConnection(sql),
  rulesetVersion: () =>
    getActiveRuleset(db).then(
      (active) => active.version,
      () => null,
    ),
  logger: true,
});

async function shutdown(signal: string) {
  app.log.info({ signal }, "shutting down");
  await app.close();
  await close();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

try {
  await app.listen({ host: "0.0.0.0", port: env.apiPort });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
