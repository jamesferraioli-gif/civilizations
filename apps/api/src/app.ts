import Fastify, { type FastifyInstance } from "fastify";

export interface AppDeps {
  /** Git commit hash of the running build. */
  commit: string;
  /** Resolves true when the database answers. Must not throw. */
  checkDatabase: () => Promise<boolean>;
  logger?: boolean;
}

export interface HealthResponse {
  status: "ok" | "degraded";
  commit: string;
  database: { ok: boolean };
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false });

  // 200 only when the database is reachable, so deploy smoke tests and the
  // platform health check both fail on a broken database connection.
  app.get("/health", async (_request, reply) => {
    const ok = await deps.checkDatabase();
    const body: HealthResponse = {
      status: ok ? "ok" : "degraded",
      commit: deps.commit,
      database: { ok },
    };
    return reply.code(ok ? 200 : 503).send(body);
  });

  return app;
}
