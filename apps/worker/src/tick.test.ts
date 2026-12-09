import type { ServerEnv } from "@civ/config";
import { describe, expect, it } from "vitest";
import { tick } from "./tick";

const env = (overrides: Partial<ServerEnv>): ServerEnv => ({
  appEnv: "staging",
  databaseUrl: "postgres://u:p@h/d",
  redisUrl: "redis://h:6379",
  apiPort: 4000,
  gitCommit: "abc1234",
  yearIntervalMinutes: null,
  ...overrides,
});

function run(options: {
  env: ServerEnv;
  now: string;
  force?: boolean;
  databaseOk?: boolean;
  rulesetVersion?: number | null;
}) {
  const logs: Record<string, unknown>[] = [];
  let databaseChecks = 0;
  return tick({
    env: options.env,
    now: new Date(options.now),
    force: options.force ?? false,
    checkDatabase: async () => {
      databaseChecks++;
      return options.databaseOk ?? true;
    },
    loadRulesetVersion: async () =>
      options.rulesetVersion === undefined ? 1 : options.rulesetVersion,
    log: (entry) => logs.push(entry),
  }).then((exitCode) => ({ exitCode, logs, databaseChecks }));
}

describe("worker tick", () => {
  it("runs every 10 minutes on staging when the interval is 10", async () => {
    const staging = env({ yearIntervalMinutes: 10 });
    const on = await run({ env: staging, now: "2026-03-09T14:20:03Z" });
    const off = await run({ env: staging, now: "2026-03-09T14:21:03Z" });
    expect(on.logs[0]?.event).toBe("worker.run");
    expect(off.logs[0]?.event).toBe("worker.skipped");
    expect(off.databaseChecks).toBe(0);
  });

  it("runs in production whatever the minute, and logs the commit", async () => {
    const result = await run({ env: env({ appEnv: "production" }), now: "2026-03-09T00:00:05Z" });
    expect(result.exitCode).toBe(0);
    expect(result.logs[0]).toMatchObject({
      event: "worker.run",
      commit: "abc1234",
      rulesetVersion: 1,
    });
  });

  it("runs off schedule when forced", async () => {
    const result = await run({ env: env({}), now: "2026-03-09T12:34:00Z", force: true });
    expect(result.logs[0]?.event).toBe("worker.run");
  });

  it("exits non-zero when the database is unreachable, so the host records a failed run", async () => {
    const result = await run({
      env: env({ appEnv: "production" }),
      now: "2026-03-09T00:00:05Z",
      databaseOk: false,
    });
    expect(result.exitCode).toBe(1);
  });

  it("exits non-zero when no valid ruleset is active, so a year is never resolved without one", async () => {
    const result = await run({
      env: env({ appEnv: "production" }),
      now: "2026-03-09T00:00:05Z",
      rulesetVersion: null,
    });
    expect(result.exitCode).toBe(1);
    expect(result.logs[0]).toMatchObject({ event: "worker.run", rulesetVersion: null });
  });
});
