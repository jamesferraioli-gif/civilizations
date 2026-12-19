import type { ServerEnv } from "@civ/config";
import type { ActiveWorld } from "@civ/db";
import { describe, expect, it } from "vitest";
import type { YearReport } from "./monitoring";
import type { ResolveYearResult } from "./resolve-year";
import { tick } from "./tick";

const env = (overrides: Partial<ServerEnv> = {}): ServerEnv => ({
  appEnv: "production",
  databaseUrl: "postgres://u:p@h/d",
  redisUrl: "redis://h:6379",
  apiPort: 4000,
  gitCommit: "abc1234",
  yearIntervalMinutes: null,
  appUrl: null,
  email: null,
  google: null,
  sentryDsn: null,
  sentryTest: false,
  opsToken: null,
  tickHeartbeatUrl: null,
  adminEmails: [],
  ...overrides,
});

/** A stand-in world that moves on a year, starting at the moment given, when resolved. */
function fakeWorld(yearStartedAt: string) {
  const world: ActiveWorld = { id: 1, number: 1, year: 7, yearStartedAt: new Date(yearStartedAt) };
  return world;
}

function run(options: {
  env?: ServerEnv;
  now: string;
  worlds?: ActiveWorld[];
  force?: boolean;
  databaseOk?: boolean;
  rulesetVersion?: number | null;
  sweepFails?: boolean;
  result?: (worldId: number, year: number) => ResolveYearResult;
}) {
  const logs: Record<string, unknown>[] = [];
  const resolved: { worldId: number; year: number }[] = [];
  const reports: YearReport[] = [];
  let sweeps = 0;
  return tick({
    env: options.env ?? env(),
    now: new Date(options.now),
    force: options.force ?? false,
    checkDatabase: async () => options.databaseOk ?? true,
    loadRulesetVersion: async () =>
      options.rulesetVersion === undefined ? 1 : options.rulesetVersion,
    listActiveWorlds: async () => options.worlds ?? [fakeWorld("2026-05-01T00:00:20Z")],
    resolveYear: async (worldId, year) => {
      resolved.push({ worldId, year });
      return (
        options.result?.(worldId, year) ?? {
          status: "resolved",
          worldId,
          year,
          nextYear: year + 1,
          deaths: 0,
          births: 0,
          living: 0,
          steps: [],
          newWorldNumber: null,
        }
      );
    },
    sweepExpiredAuth: async () => {
      sweeps++;
      if (options.sweepFails) throw new Error("sweep failed");
      return { sessions: 2, magicLinks: 3 };
    },
    log: (entry) => logs.push(entry),
    report: async (report) => {
      reports.push(report);
    },
  }).then((exitCode) => ({ exitCode, logs, resolved, sweeps, reports }));
}

const events = (logs: Record<string, unknown>[]) => logs.map((entry) => entry.event);

describe("worker tick", () => {
  it("does nothing before the deadline", async () => {
    const result = await run({ now: "2026-05-01T23:55:00Z" });
    expect(result.exitCode).toBe(0);
    expect(result.resolved).toEqual([]);
    expect(result.logs[0]).toMatchObject({ event: "worker.skipped", reason: "no year is due" });
    expect(result.sweeps).toBe(0);
  });

  it("resolves the current year at the deadline, and logs the commit", async () => {
    const result = await run({ now: "2026-05-02T00:00:00Z" });
    expect(result.exitCode).toBe(0);
    expect(result.resolved).toEqual([{ worldId: 1, year: 7 }]);
    expect(events(result.logs)).toEqual(["worker.run", "worker.year", "worker.auth_sweep"]);
    expect(result.logs[0]).toMatchObject({ commit: "abc1234", appEnv: "production" });
    expect(result.logs[1]).toMatchObject({ world: 1, year: 7, status: "resolved" });
  });

  it("catches up a year missed at midnight when it starts at 06:00, once", async () => {
    // The worker was down at 00:00 on 2 May. It comes back at 06:00.
    const late = await run({ now: "2026-05-02T06:00:00Z" });
    expect(late.resolved).toEqual([{ worldId: 1, year: 7 }]);

    // The year it resolved began the next one at 06:00. A minute later nothing is due...
    const next = [{ id: 1, number: 1, year: 8, yearStartedAt: new Date("2026-05-02T06:00:05Z") }];
    for (const now of ["2026-05-02T06:01:00Z", "2026-05-02T12:00:00Z", "2026-05-02T23:59:00Z"]) {
      expect((await run({ now, worlds: next })).resolved).toEqual([]);
    }
    // ...and the following year is not skipped: it is due at the very next midnight.
    const midnight = await run({ now: "2026-05-03T00:00:00Z", worlds: next });
    expect(midnight.resolved).toEqual([{ worldId: 1, year: 8 }]);
  });

  it("follows the staging interval when one is set", async () => {
    const staging = env({ appEnv: "staging", yearIntervalMinutes: 10 });
    const worlds = [fakeWorld("2026-05-01T12:10:03Z")];
    expect((await run({ env: staging, worlds, now: "2026-05-01T12:19:00Z" })).resolved).toEqual([]);
    expect(
      (await run({ env: staging, worlds, now: "2026-05-01T12:20:00Z" })).resolved,
    ).toHaveLength(1);
  });

  it("resolves when forced, whatever the clock says", async () => {
    const result = await run({ now: "2026-05-01T09:00:00Z", force: true });
    expect(result.resolved).toHaveLength(1);
    expect(result.logs[1]).toMatchObject({ reason: "forced" });
  });

  it("resolves every active world that is due", async () => {
    const worlds = [
      { id: 1, number: 1, year: 7, yearStartedAt: new Date("2026-05-01T00:00:20Z") },
      { id: 2, number: 2, year: 3, yearStartedAt: new Date("2026-05-01T00:00:25Z") },
    ];
    const result = await run({ now: "2026-05-02T00:00:00Z", worlds });
    expect(result.resolved).toEqual([
      { worldId: 1, year: 7 },
      { worldId: 2, year: 3 },
    ]);
  });

  it("skips quietly when there is no active world", async () => {
    const result = await run({ now: "2026-05-02T00:00:00Z", worlds: [] });
    expect(result.exitCode).toBe(0);
    expect(result.logs[0]).toMatchObject({ event: "worker.skipped", reason: "no active world" });
  });

  it("exits non-zero when the database is unreachable, so the host records a failed run", async () => {
    const result = await run({ now: "2026-05-02T00:00:00Z", databaseOk: false });
    expect(result.exitCode).toBe(1);
    expect(result.resolved).toEqual([]);
    expect(result.logs[0]).toMatchObject({ event: "worker.run", databaseOk: false });
  });

  it("exits non-zero when no valid ruleset is active, and resolves nothing without one", async () => {
    const result = await run({ now: "2026-05-02T00:00:00Z", rulesetVersion: null });
    expect(result.exitCode).toBe(1);
    expect(result.resolved).toEqual([]);
    expect(result.logs[0]).toMatchObject({ event: "worker.run", rulesetVersion: null });
  });

  it("exits non-zero when a year fails, and logs why", async () => {
    const result = await run({
      now: "2026-05-02T00:00:00Z",
      result: (worldId, year) => ({
        status: "failed",
        worldId,
        year,
        error: "Error: famine broke\n    at somewhere",
        steps: [],
      }),
    });
    expect(result.exitCode).toBe(1);
    expect(result.logs[1]).toMatchObject({ status: "failed", error: "Error: famine broke" });
  });

  it("treats a year another worker already finished as success", async () => {
    const result = await run({
      now: "2026-05-02T00:00:00Z",
      result: (worldId, year) => ({ status: "already_finished", worldId, year }),
    });
    expect(result.exitCode).toBe(0);
  });

  it("clears expired sessions and sign-in links on a due run, and survives that failing", async () => {
    const ok = await run({ now: "2026-05-02T00:00:00Z" });
    expect(ok.sweeps).toBe(1);
    expect(ok.logs[2]).toEqual({ event: "worker.auth_sweep", sessions: 2, magicLinks: 3 });

    const failing = await run({ now: "2026-05-02T00:00:00Z", sweepFails: true });
    expect(failing.exitCode).toBe(0);
    expect(failing.logs[2]).toMatchObject({ event: "worker.auth_sweep_failed" });
  });

  describe("what monitoring is told", () => {
    it("a finished year, so the heartbeat pings", async () => {
      const result = await run({ now: "2026-05-02T00:00:00Z" });
      expect(result.reports).toEqual([{ status: "finished", world: 1, year: 7 }]);
    });

    it("a year another worker finished also counts as finished", async () => {
      const result = await run({
        now: "2026-05-02T00:00:00Z",
        result: (worldId, year) => ({ status: "already_finished", worldId, year }),
      });
      expect(result.reports).toEqual([{ status: "finished", world: 1, year: 7 }]);
    });

    it("a failed year, with the first line of the error", async () => {
      const result = await run({
        now: "2026-05-02T00:00:00Z",
        result: (worldId, year) => ({
          status: "failed",
          worldId,
          year,
          error: "Error: famine broke\n    at somewhere",
          steps: [],
        }),
      });
      expect(result.reports).toEqual([
        { status: "failed", world: 1, year: 7, error: "Error: famine broke" },
      ]);
    });

    it("an unreachable database or a missing ruleset, as failures", async () => {
      expect((await run({ now: "2026-05-02T00:00:00Z", databaseOk: false })).reports).toEqual([
        { status: "failed", world: null, year: null, error: "database unreachable" },
      ]);
      expect((await run({ now: "2026-05-02T00:00:00Z", rulesetVersion: null })).reports).toEqual([
        { status: "failed", world: null, year: null, error: "no valid ruleset" },
      ]);
    });

    it("nothing when no year was due: the heartbeat only beats for a resolved year", async () => {
      expect((await run({ now: "2026-05-01T12:00:00Z" })).reports).toEqual([]);
    });
  });
});
