import { loadEnv } from "@civ/config";
import { checkConnection, createDb, loadActiveRuleset, sweepExpiredAuth } from "@civ/db";
import { tick } from "./tick";

// Entry point invoked by the host cron. Pass --force to run regardless of the clock.
async function main(): Promise<number> {
  const env = loadEnv();
  const { db, sql, close } = createDb(env.databaseUrl, { max: 1 });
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
      sweepExpiredAuth: () => sweepExpiredAuth(db, new Date()),
      log: (entry) => console.log(JSON.stringify(entry)),
    });
  } finally {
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
