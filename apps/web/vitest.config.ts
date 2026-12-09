import { defineConfig } from "vitest/config";

export default defineConfig({
  // Compile JSX the way Next does, with no React import in each file.
  oxc: { jsx: { runtime: "automatic" } },
  esbuild: { jsx: "automatic" },
  test: { environment: "jsdom" },
});
