import { type ServerEnv, decideRun } from "@civ/config";

export interface TickDeps {
  env: ServerEnv;
  now: Date;
  force: boolean;
  /** Resolves true when the database answers. Must not throw. */
  checkDatabase: () => Promise<boolean>;
  log: (entry: Record<string, unknown>) => void;
}

/**
 * One invocation of the worker. Returns the process exit code.
 *
 * This part delivers the scheduling shell only: it decides whether this invocation
 * is due, proves it can reach the database, logs, and exits. The year resolver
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
  deps.log({ event: "worker.run", ...base, databaseOk });
  return databaseOk ? 0 : 1;
}
