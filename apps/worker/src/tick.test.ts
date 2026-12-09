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
  appUrl: null,
  email: null,
  google: null,
  ...overrides,
});

function run(options: {
  env: ServerEnv;
  now: string;
  force?: boolean;
  databaseOk?: boolean;
  rulesetVersion?: number | null;
  sweepFails?: boolean;
}) {
  const logs: Record<string, unknown>[] = [];
  let databaseChecks = 0;
  let sweeps = 0;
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
    sweepExpiredAuth: async () => {
      sweeps++;
      if (options.sweepFails) throw new Error("sweep failed");
      return { sessions: 2, magicLinks: 3 };
    },
    log: (entry) => logs.push(entry),
  }).then((exitCode) => ({ exitCode, logs, databaseChecks, sweeps }));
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

  it("clears expired sessions and sign-in links on a due run only", async () => {
    const staging = env({ yearIntervalMinutes: 10 });
    const due = await run({ env: staging, now: "2026-05-01T12:10:00Z" });
    expect(due.sweeps).toBe(1);
    expect(due.logs[1]).toEqual({ event: "worker.auth_sweep", sessions: 2, magicLinks: 3 });

    const skipped = await run({ env: staging, now: "2026-05-01T12:11:00Z" });
    expect(skipped.sweeps).toBe(0);

    const noDatabase = await run({ env: staging, now: "2026-05-01T12:10:00Z", databaseOk: false });
    expect(noDatabase.sweeps).toBe(0);
  });

  it("logs a failed clean-up without failing the run", async () => {
    const result = await run({
      env: env({ yearIntervalMinutes: 10 }),
      now: "2026-05-01T12:10:00Z",
      sweepFails: true,
    });
    expect(result.exitCode).toBe(0);
    expect(result.logs[1]).toMatchObject({ event: "worker.auth_sweep_failed" });
  });
});
