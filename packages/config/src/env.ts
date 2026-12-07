import { z } from "zod";

export const APP_ENVS = ["development", "test", "staging", "production"] as const;
export type AppEnv = (typeof APP_ENVS)[number];

/**
 * Connection strings for the local docker-compose services.
 * Used only when APP_ENV is development or test, so `pnpm dev` works with no .env file.
 * Staging and production must set every value explicitly.
 */
export const LOCAL_DEFAULTS = {
  DATABASE_URL: "postgres://civ:civ@localhost:5432/civilizations",
  REDIS_URL: "redis://localhost:6379",
  API_URL: "http://localhost:4000",
} as const;

/** Variables a developer may set. .env.example must list exactly these; a test checks it. */
export const ENV_EXAMPLE_NAMES = [
  "APP_ENV",
  "DATABASE_URL",
  "REDIS_URL",
  "API_PORT",
  "API_URL",
  "GIT_COMMIT",
  "STAGING_YEAR_INTERVAL_MINUTES",
] as const;

/** Variables injected by the hosting platform. Read here, never set by hand. */
export const PLATFORM_ENV_NAMES = ["PORT", "RENDER_GIT_COMMIT", "API_INTERNAL_HOSTPORT"] as const;

export class EnvError extends Error {
  constructor(problems: string[]) {
    // Variable names and reasons only. Values are never included in the message.
    super(`Invalid environment:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "EnvError";
  }
}

type EnvSource = Record<string, string | undefined>;

const blankToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(blankToUndefined, schema.optional());

const port = z.coerce.number().int().min(1).max(65535);

const rawSchema = z.object({
  APP_ENV: optional(z.enum(APP_ENVS)),
  DATABASE_URL: optional(
    z.string().regex(/^postgres(ql)?:\/\//, "must start with postgres:// or postgresql://"),
  ),
  REDIS_URL: optional(z.string().regex(/^rediss?:\/\//, "must start with redis:// or rediss://")),
  API_PORT: optional(port),
  PORT: optional(port),
  API_URL: optional(z.string().regex(/^https?:\/\//, "must start with http:// or https://")),
  API_INTERNAL_HOSTPORT: optional(z.string()),
  GIT_COMMIT: optional(z.string()),
  RENDER_GIT_COMMIT: optional(z.string()),
  STAGING_YEAR_INTERVAL_MINUTES: optional(z.coerce.number().int().min(1).max(1440)),
});

type Raw = z.infer<typeof rawSchema>;

function parse(source: EnvSource): Raw {
  const result = rawSchema.safeParse(source);
  if (!result.success) {
    throw new EnvError(
      result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`),
    );
  }
  return result.data;
}

function isLocal(appEnv: AppEnv): boolean {
  return appEnv === "development" || appEnv === "test";
}

export interface ServerEnv {
  appEnv: AppEnv;
  databaseUrl: string;
  redisUrl: string;
  apiPort: number;
  gitCommit: string;
  /**
   * Minutes between year resolutions on staging, or null for the normal daily deadline.
   * Always null outside staging, so production ignores STAGING_YEAR_INTERVAL_MINUTES.
   */
  yearIntervalMinutes: number | null;
}

/** Environment for the API and the worker. Throws EnvError naming every problem at once. */
export function loadEnv(source: EnvSource = process.env): ServerEnv {
  const raw = parse(source);
  const appEnv = raw.APP_ENV ?? "development";
  const local = isLocal(appEnv);
  const missing: string[] = [];

  const databaseUrl = raw.DATABASE_URL ?? (local ? LOCAL_DEFAULTS.DATABASE_URL : undefined);
  if (!databaseUrl) missing.push(`DATABASE_URL: required when APP_ENV is ${appEnv}`);

  const redisUrl = raw.REDIS_URL ?? (local ? LOCAL_DEFAULTS.REDIS_URL : undefined);
  if (!redisUrl) missing.push(`REDIS_URL: required when APP_ENV is ${appEnv}`);

  if (!databaseUrl || !redisUrl) throw new EnvError(missing);

  return Object.freeze({
    appEnv,
    databaseUrl,
    redisUrl,
    apiPort: raw.API_PORT ?? raw.PORT ?? 4000,
    gitCommit: raw.GIT_COMMIT ?? raw.RENDER_GIT_COMMIT ?? "unknown",
    yearIntervalMinutes: appEnv === "staging" ? (raw.STAGING_YEAR_INTERVAL_MINUTES ?? null) : null,
  });
}

export interface WebEnv {
  appEnv: AppEnv;
  apiUrl: string;
  gitCommit: string;
}

/** Environment for the web app, which talks to the API and never to the database. */
export function loadWebEnv(source: EnvSource = process.env): WebEnv {
  const raw = parse(source);
  const appEnv = raw.APP_ENV ?? "development";

  const apiUrl =
    raw.API_URL ??
    (raw.API_INTERNAL_HOSTPORT ? `http://${raw.API_INTERNAL_HOSTPORT}` : undefined) ??
    (isLocal(appEnv) ? LOCAL_DEFAULTS.API_URL : undefined);
  if (!apiUrl) throw new EnvError([`API_URL: required when APP_ENV is ${appEnv}`]);

  return Object.freeze({
    appEnv,
    apiUrl: apiUrl.replace(/\/+$/, ""),
    gitCommit: raw.GIT_COMMIT ?? raw.RENDER_GIT_COMMIT ?? "unknown",
  });
}
