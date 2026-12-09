import { type ServerEnv, decideRun } from "@civ/config";

export interface TickDeps {
  env: ServerEnv;
  now: Date;
  force: boolean;
  /** Resolves true when the database answers. Must not throw. */
  checkDatabase: () => Promise<boolean>;
  /**
   * Loads the active ruleset and resolves its version, or null if none loads.
   * Called once, at the start of a due run, so one year uses one ruleset. Must not throw.
   */
  loadRulesetVersion: () => Promise<number | null>;
  /**
   * Removes expired sessions and sign-in links, and resolves how many of each.
   * Housekeeping: a failure is logged and does not fail the run.
   */
  sweepExpiredAuth: () => Promise<{ sessions: number; magicLinks: number }>;
  log: (entry: Record<string, unknown>) => void;
}

/**
 * One invocation of the worker. Returns the process exit code.
 *
 * This part delivers the scheduling shell only: it decides whether this invocation
 * is due, proves it can reach the database and load the ruleset, logs, and exits. The year resolver
 * replaces the body of the "due" branch in a later part.
 */
export async function tick(deps: TickDeps): Promise<number> {
  const decision = decideRun(deps.now, {
    appEnv: deps.env.appEnv,
    yearIntervalMinutes: deps.env.yearIntervalMinutes,
    force: deps.force,
  });

  const base = {
    appEnv: deps.env.appEnv,
    commit: deps.env.gitCommit,
    at: deps.now.toISOString(),
    reason: decision.reason,
  };

  if (!decision.due) {
    deps.log({ event: "worker.skipped", ...base });
    return 0;
  }

  const databaseOk = await deps.checkDatabase();
  const rulesetVersion = databaseOk ? await deps.loadRulesetVersion() : null;
  deps.log({ event: "worker.run", ...base, databaseOk, rulesetVersion });

  if (databaseOk) {
    try {
      deps.log({ event: "worker.auth_sweep", ...(await deps.sweepExpiredAuth()) });
    } catch (error) {
      deps.log({
        event: "worker.auth_sweep_failed",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  // A year cannot be resolved without a database and a valid ruleset.
  return databaseOk && rulesetVersion !== null ? 0 : 1;
}
