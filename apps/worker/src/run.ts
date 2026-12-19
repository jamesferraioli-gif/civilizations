import { loadEnv } from "@civ/config";
import {
  checkConnection,
  createDb,
  listActiveWorlds,
  loadActiveRuleset,
  sweepExpiredAuth,
} from "@civ/db";
import { sendTestError, startMonitoring } from "./monitoring";
import { buildRegistry } from "./registry";
import { resolveYear } from "./resolve-year";
import { tick } from "./tick";

// Entry point invoked by the host cron. Pass --force to resolve the current year now,
// whether or not its deadline has passed.
async function main(): Promise<number> {
  const env = loadEnv();
  const { db, sql, close } = createDb(env.databaseUrl, { max: 2 });
  const log = (entry: Record<string, unknown>) => console.log(JSON.stringify(entry));
  const registry = buildRegistry();
  const monitoring = startMonitoring({
    sentryDsn: env.sentryDsn,
    heartbeatUrl: env.tickHeartbeatUrl,
    release: env.gitCommit,
    environment: env.appEnv,
    log,
  });
  if (env.sentryTest && env.sentryDsn) sendTestError();
  try {
    return await tick({
      env,
      now: new Date(),
      force: process.argv.includes("--force"),
      checkDatabase: () => checkConnection(sql),
      loadRulesetVersion: () =>
        loadActiveRuleset(db).then(
          (active) => active.version,
          () => null,
        ),
      listActiveWorlds: () => listActiveWorlds(db),
      resolveYear: (worldId, year) =>
        resolveYear({ db, registry, log, bots: true, situations: true }, worldId, year),
      sweepExpiredAuth: () => sweepExpiredAuth(db, new Date()),
      log,
      report: monitoring.report,
    });
  } finally {
    await monitoring.flush();
    await close();
  }
}

main().then(
  (exitCode) => process.exit(exitCode),
  (error: unknown) => {
    console.error(
      JSON.stringify({
        event: "worker.failed",
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exit(1);
  },
);
