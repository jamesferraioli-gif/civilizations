import { fileURLToPath } from "node:url";
import { loadEnv } from "@civ/config";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDb } from "./client";

// Resolves to packages/db/migrations from both src/ (tsx) and dist/ (bundled).
const migrationsFolder = fileURLToPath(new URL("../migrations", import.meta.url));

async function main() {
  const env = loadEnv();
  const { db, close } = createDb(env.databaseUrl, { max: 1 });
  try {
    await migrate(db, { migrationsFolder });
    console.log(JSON.stringify({ event: "db.migrate", status: "ok", appEnv: env.appEnv }));
  } finally {
    await close();
  }
}

main().catch((error: unknown) => {
  // A failed migration must fail the release, so exit non-zero.
  console.error(
    JSON.stringify({
      event: "db.migrate",
      status: "failed",
      message: error instanceof Error ? error.message : String(error),
    }),
  );
  process.exit(1);
});
