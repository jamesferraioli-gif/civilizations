import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // These suites run against a real database, next to the other packages'
    // suites. On a busy machine a test that resolves many years can take several
    // times as long as it does alone, so the limits leave room for that.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
