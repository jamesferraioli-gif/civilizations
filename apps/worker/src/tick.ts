import { type ServerEnv, isYearDue } from "@civ/config";
import type { ActiveWorld } from "@civ/db";
import type { YearReport } from "./monitoring";
import type { ResolveYearResult } from "./resolve-year";

export interface TickDeps {
  env: ServerEnv;
  now: Date;
  force: boolean;
  /** Resolves true when the database answers. Must not throw. */
  checkDatabase: () => Promise<boolean>;
  /** Resolves the active ruleset's version, or null if none loads. Must not throw. */
  loadRulesetVersion: () => Promise<number | null>;
  /** Every active world, with when its current year began. */
  listActiveWorlds: () => Promise<ActiveWorld[]>;
  /** Resolves one year of one world. Must not throw: a failure is a result. */
  resolveYear: (worldId: number, year: number) => Promise<ResolveYearResult>;
  /**
   * Removes expired sessions and sign-in links, and resolves how many of each.
   * Housekeeping: a failure is logged and does not fail the run.
   */
  sweepExpiredAuth: () => Promise<{ sessions: number; magicLinks: number }>;
  log: (entry: Record<string, unknown>) => void;
  /** Tells monitoring how each year went. Must not throw. */
  report?: (report: YearReport) => Promise<void>;
}

/**
 * One invocation of the worker. Returns the process exit code.
 *
 * The host cron invokes this often. For each active world it asks whether the
 * current year's deadline has passed, and if so resolves that one year. A world
 * whose year was missed (the worker was down at the deadline) is therefore
 * resolved on the first invocation after it comes back, exactly once, and its
 * next year falls due at the next deadline as usual.
 */
export async function tick(deps: TickDeps): Promise<number> {
  const base = {
    appEnv: deps.env.appEnv,
    commit: deps.env.gitCommit,
    at: deps.now.toISOString(),
  };

  const report = deps.report ?? (async () => undefined);
  if (!(await deps.checkDatabase())) {
    deps.log({ event: "worker.run", ...base, databaseOk: false, rulesetVersion: null });
    await report({ status: "failed", world: null, year: null, error: "database unreachable" });
    return 1;
  }

  const worlds = await deps.listActiveWorlds();
  const due = worlds
    .map((world) => ({
      world,
      decision: isYearDue(deps.now, world.yearStartedAt, {
        appEnv: deps.env.appEnv,
        yearIntervalMinutes: deps.env.yearIntervalMinutes,
        force: deps.force,
      }),
    }))
    .filter((entry) => entry.decision.due);

  if (due.length === 0) {
    deps.log({
      event: "worker.skipped",
      ...base,
      reason: worlds.length === 0 ? "no active world" : "no year is due",
    });
    return 0;
  }

  // A year cannot be resolved without a valid ruleset.
  const rulesetVersion = await deps.loadRulesetVersion();
  deps.log({ event: "worker.run", ...base, databaseOk: true, rulesetVersion });
  if (rulesetVersion === null) {
    await report({ status: "failed", world: null, year: null, error: "no valid ruleset" });
    return 1;
  }

  let failed = false;
  for (const { world, decision } of due) {
    const result = await deps.resolveYear(world.id, world.year);
    deps.log({
      event: "worker.year",
      world: world.number,
      year: world.year,
      reason: decision.reason,
      status: result.status,
      ...(result.status === "failed" ? { error: result.error.split("\n")[0] } : {}),
      ...(result.status === "resolved" && result.newWorldNumber !== null
        ? { worldEnded: true, newWorld: result.newWorldNumber }
        : {}),
      ...(result.status === "not_resolvable" ? { detail: result.reason } : {}),
    });
    if (result.status === "failed" || result.status === "not_resolvable") {
      failed = true;
      await report({
        status: "failed",
        world: world.number,
        year: world.year,
        error: result.status === "failed" ? result.error.split("\n")[0]! : result.reason,
      });
    } else {
      await report({ status: "finished", world: world.number, year: world.year });
    }
  }

  try {
    deps.log({ event: "worker.auth_sweep", ...(await deps.sweepExpiredAuth()) });
  } catch (error) {
    deps.log({
      event: "worker.auth_sweep_failed",
      message: error instanceof Error ? error.message : String(error),
    });
  }

  // A failed year makes the host record a failed run. The next invocation tries it again.
  return failed ? 1 : 0;
}
