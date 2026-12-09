import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { drizzle } from "drizzle-orm/postgres-js";
import { runDbCommand } from "./cli";
import { publishRuleset } from "./ruleset";
import * as schema from "./schema";

// Publishes a ruleset JSON file as the next version and makes it active.
//
//   pnpm ruleset:publish path/to/ruleset.json [--dry-run] [--notes="why"]
//
// The file is validated first. If any field is missing or out of range, the
// command names every such field, exits non-zero and writes nothing.
runDbCommand("ruleset.publish", async ({ sql, args }) => {
  const file = args.find((arg) => !arg.startsWith("--"));
  if (!file) {
    throw new Error("Usage: pnpm ruleset:publish <file.json> [--dry-run] [--notes=...]");
  }
  const dryRun = args.includes("--dry-run");
  const notes = args.find((arg) => arg.startsWith("--notes="))?.slice("--notes=".length);

  // pnpm runs this script from packages/db, so resolve the path from where the
  // person actually typed the command.
  const path = resolve(process.env.INIT_CWD ?? process.cwd(), file);
  let candidate: unknown;
  try {
    candidate = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`Could not read ${path} as JSON: ${(error as Error).message}`, {
      cause: error,
    });
  }

  const result = await publishRuleset(drizzle(sql, { schema }), candidate, { dryRun, notes });

  const against =
    result.previousVersion === null ? "an empty ruleset" : `version ${result.previousVersion}`;
  console.log(`Changes against ${against}:`);
  if (result.changes.length === 0) console.log("  (none)");
  for (const change of result.changes) {
    console.log(
      `  ${change.field}: ${JSON.stringify(change.from)} -> ${JSON.stringify(change.to)}`,
    );
  }

  if (dryRun) console.log(`Dry run: version ${result.version} was not published.`);
  else if (!result.published) console.log("Identical to the active ruleset: nothing published.");
  else console.log(`Published version ${result.version}. It is now the active ruleset.`);

  return {
    published: result.published,
    version: result.published ? result.version : result.previousVersion,
    changedFields: result.changes.length,
  };
});
