import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Test files share one database, and some of them rebuild it, so they run one at a time.
    fileParallelism: false,
  },
});
