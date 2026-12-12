import { defineConfig } from "tsup";

export default defineConfig({
  entry: { run: "src/run.ts", rerun: "src/rerun.ts" },
  format: "esm",
  target: "node22",
  platform: "node",
  clean: true,
  // Workspace packages are TypeScript source, so they are bundled in.
  noExternal: [/^@civ\//],
});
