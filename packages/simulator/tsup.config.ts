import { defineConfig } from "tsup";

export default defineConfig({
  // One file: the command line is also what each worker thread runs.
  entry: { cli: "src/cli.ts" },
  format: "esm",
  target: "node22",
  platform: "node",
  clean: true,
  // Workspace packages are TypeScript source, so they are bundled in.
  noExternal: [/^@civ\//],
});
