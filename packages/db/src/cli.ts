import { type ServerEnv, loadEnv } from "@civ/config";
import { type Sql, createDb } from "./client";

/**
 * Shared wrapper for the database command-line scripts: loads the environment,
 * opens one connection, logs one JSON line, and exits non-zero on failure so a
 * failed step fails the deploy or the CI job that ran it.
 */
export function runDbCommand(
  event: string,
  command: (context: { env: ServerEnv; sql: Sql; args: string[] }) => Promise<object>,
): void {
  const main = async () => {
    const env = loadEnv();
    const { sql, close } = createDb(env.databaseUrl, { max: 1 });
    try {
      const result = await command({ env, sql, args: process.argv.slice(2) });
      console.log(JSON.stringify({ event, status: "ok", appEnv: env.appEnv, ...result }));
    } finally {
      await close();
    }
  };

  main().catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event,
        status: "failed",
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exit(1);
  });
}
