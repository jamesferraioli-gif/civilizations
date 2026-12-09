import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnv } from "@civ/config";
import { RULESET_DEFAULTS } from "@civ/rules";
import { createDb } from "./client";
import { loadActiveRuleset } from "./ruleset";

// Shows a ruleset as JSON, ready to edit and pass to `pnpm ruleset:publish`.
//
//   pnpm ruleset:show                       print the active ruleset
//   pnpm ruleset:show --out=ruleset.json    save it to a file instead
//   pnpm ruleset:show --defaults            the starting values built into this release
//
// Prefer --out to redirecting the output: pnpm adds its own header lines to
// redirected output, and some Windows shells save redirected text in an
// encoding that is not valid JSON.
async function main() {
  const args = process.argv.slice(2);
  const out = args.find((arg) => arg.startsWith("--out="))?.slice("--out=".length);

  let ruleset: unknown = RULESET_DEFAULTS;
  let label = "the default ruleset";
  if (!args.includes("--defaults")) {
    const { db, close } = createDb(loadEnv().databaseUrl, { max: 1 });
    try {
      const active = await loadActiveRuleset(db);
      ruleset = active.ruleset;
      label = `ruleset version ${active.version}`;
    } finally {
      await close();
    }
  }

  const json = `${JSON.stringify(ruleset, null, 2)}\n`;
  if (out) {
    // pnpm runs this script from packages/db, so resolve the path from where the
    // person actually typed the command.
    const path = resolve(process.env.INIT_CWD ?? process.cwd(), out);
    writeFileSync(path, json, "utf8");
    console.log(`Wrote ${label} to ${path}`);
  } else {
    process.stdout.write(json);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
