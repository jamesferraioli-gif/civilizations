import { defineConfig } from "tsup";

// Bundles the migration runner so production can run it with plain node,
// as a separate deploy step before the new release starts.
export default defineConfig({
  entry: { migrate: "src/migrate.ts" },
  format: "esm",
  target: "node22",
  platform: "node",
  clean: true,
  noExternal: [/^@civ\//],
});
