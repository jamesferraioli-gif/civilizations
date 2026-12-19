import { timingSafeEqual } from "node:crypto";
import Fastify, { type FastifyInstance, type FastifyReply } from "fastify";
import { type AuthDeps, installAuth } from "./auth/plugin";
import { installEmail } from "./email/routes";
import { installChronicle } from "./chronicle/routes";
import { installProjects } from "./projects/routes";
import { installRegions } from "./regions/routes";
import { type EventsDeps, installEvents } from "./events/routes";
import { installLineage } from "./lineage/routes";
import { installSkills } from "./skills/routes";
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
  /**
   * Resolves whether Redis answers, or null when no Redis is configured. Must not
   * throw. Reported by /health; nothing uses Redis yet, so it does not change
   * the status.
   */
  checkRedis?: () => Promise<boolean | null>;
  /** Sends an unexpected error to error tracking. Left out, errors are only logged. */
  reportError?: (error: Error, context: { method: string; url: string }) => void;
  /**
   * The secret that unlocks POST /ops/sentry-test. Null or left out, that route
   * answers 404.
   */
  opsToken?: string | null;
  logger?: boolean;
}

export interface HealthResponse {
  status: "ok" | "degraded";
  commit: string;
  database: { ok: boolean };
  /** Null when no Redis is configured. */
  redis: { ok: boolean | null };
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
      ruleset: deps.world?.ruleset,
      now: deps.auth.now,
    });
    if (deps.turn) {
      installTurn(app, {
        ...deps.turn,
        ruleset: deps.turn.ruleset ?? deps.world?.ruleset,
        db: deps.auth.db,
        now: deps.auth.now,
      });
    }
    installSkills(app, { db: deps.auth.db, now: deps.auth.now });
    installEmail(app, { db: deps.auth.db });
    if (deps.world) {
      installWorld(app, { ...deps.world, db: deps.auth.db, now: deps.auth.now });
      installWorldView(app, { db: deps.auth.db, now: deps.auth.now });
      installChronicle(app, { db: deps.auth.db });
      installProjects(app, { db: deps.auth.db, ruleset: deps.world.ruleset });
      installRegions(app, { db: deps.auth.db, ruleset: deps.world.ruleset });
    }
  }

  if (deps.events) installEvents(app, deps.events);

  // Anything that ends in a server error goes to error tracking. A refused
  // request (4xx) is the caller's mistake, not the server's, and is not sent.
  if (deps.reportError) {
    const report = deps.reportError;
    app.addHook("onError", async (request, _reply, error) => {
      if ((error.statusCode ?? 500) >= 500)
        report(error, { method: request.method, url: request.url });
    });
  }

  // 200 only when the database is reachable, so deploy smoke tests and the
  // platform health check both fail on a broken database connection.
  const health = async (_request: unknown, reply: FastifyReply) => {
    const [ok, redis] = await Promise.all([
      deps.checkDatabase(),
      deps.checkRedis ? deps.checkRedis() : Promise.resolve(null),
    ]);
    const body: HealthResponse = {
      status: ok ? "ok" : "degraded",
      commit: deps.commit,
      database: { ok },
      redis: { ok: redis },
      ruleset: { version: ok ? await deps.rulesetVersion() : null },
    };
    return reply.code(ok ? 200 : 503).send(body);
  };
  app.get("/health", health);
  // The same, at the address the web app's proxy passes on.
  app.get("/api/health", health);

  // A deliberate error, to check that error tracking receives the API's errors.
  // Needs the ops token in the x-ops-token header; without a token set it does not exist.
  app.post("/ops/sentry-test", async (request, reply) => {
    const expected = deps.opsToken;
    const given = request.headers["x-ops-token"];
    const matches =
      !!expected &&
      typeof given === "string" &&
      given.length === expected.length &&
      timingSafeEqual(Buffer.from(given), Buffer.from(expected));
    if (!matches) return reply.code(404).send({ code: "NOT_FOUND", message: "Not found." });
    throw new Error("Sentry test error from the API (POST /ops/sentry-test)");
  });

  return app;
}
