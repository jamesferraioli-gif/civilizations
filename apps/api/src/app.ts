import Fastify, { type FastifyInstance } from "fastify";
import { type AuthDeps, installAuth } from "./auth/plugin";
import { type EventsDeps, installEvents } from "./events/routes";
import { installLineage } from "./lineage/routes";
import { type TurnDeps, installTurn } from "./turn/routes";
import { type WorldDeps, installWorld } from "./world/routes";
import { installWorldView } from "./worldview/routes";

export interface AppDeps {
  /** Git commit hash of the running build. */
  commit: string;
  /** Resolves true when the database answers. Must not throw. */
  checkDatabase: () => Promise<boolean>;
  /** Resolves the active ruleset's version, or null if none loads. Must not throw. */
  rulesetVersion: () => Promise<number | null>;
  /** Sign-in. Left out, the app has no sign-in routes and no sessions. */
  auth?: AuthDeps;
  /** Names no lineage may take, from the active ruleset. Left out, none are blocked. */
  blockedLineageNames?: () => Promise<readonly string[]>;
  /** The turn endpoints. Needs `auth`. Left out, they do not exist. */
  turn?: Omit<TurnDeps, "db" | "now">;
  /** The dashboard, queue, review and tick-health endpoints. Needs `auth`. */
  world?: Omit<WorldDeps, "db" | "now">;
  /** The public event stream. Left out, GET /api/events does not exist. */
  events?: EventsDeps;
  logger?: boolean;
}

export interface HealthResponse {
  status: "ok" | "degraded";
  commit: string;
  database: { ok: boolean };
  /** Informational. Null when the database is down or no valid ruleset is active. */
  ruleset: { version: number | null };
}

export function buildApp(deps: AppDeps): FastifyInstance {
  // Requests arrive through the web app and the platform's load balancer, so the
  // caller's address is taken from the forwarding header.
  const app = Fastify({ logger: deps.logger ?? false, trustProxy: true });

  if (deps.auth) {
    installAuth(app, deps.auth);
    installLineage(app, {
      db: deps.auth.db,
      blockedNames: deps.blockedLineageNames ?? (async () => []),
      now: deps.auth.now,
    });
    if (deps.turn) installTurn(app, { ...deps.turn, db: deps.auth.db, now: deps.auth.now });
    if (deps.world) {
      installWorld(app, { ...deps.world, db: deps.auth.db, now: deps.auth.now });
      installWorldView(app, { db: deps.auth.db, now: deps.auth.now });
    }
  }

  if (deps.events) installEvents(app, deps.events);

  // 200 only when the database is reachable, so deploy smoke tests and the
  // platform health check both fail on a broken database connection.
  app.get("/health", async (_request, reply) => {
    const ok = await deps.checkDatabase();
    const body: HealthResponse = {
      status: ok ? "ok" : "degraded",
      commit: deps.commit,
      database: { ok },
      ruleset: { version: ok ? await deps.rulesetVersion() : null },
    };
    return reply.code(ok ? 200 : 503).send(body);
  });

  return app;
}
