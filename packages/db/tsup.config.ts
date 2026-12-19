import { defineConfig } from "tsup";

// Bundles the database command-line scripts so they run with plain node.
// The migration runner is a separate deploy step before a new release starts.
export default defineConfig({
  entry: {
    migrate: "src/migrate.ts",
    seed: "src/seed.ts",
    rollback: "src/rollback.ts",
    reset: "src/reset.ts",
    "delete-account": "src/delete-account.ts",
  },
  format: "esm",
  target: "node22",
  platform: "node",
  clean: true,
  noExternal: [/^@civ\//],
});
