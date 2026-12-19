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
  APP_URL: "http://localhost:3000",
} as const;

/** Variables a developer may set. .env.example must list exactly these; a test checks it. */
export const ENV_EXAMPLE_NAMES = [
  "APP_ENV",
  "DATABASE_URL",
  "REDIS_URL",
  "API_PORT",
  "API_URL",
  "APP_URL",
  "RESEND_API_KEY",
  "EMAIL_FROM",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GIT_COMMIT",
  "STAGING_YEAR_INTERVAL_MINUTES",
  "SENTRY_DSN",
  "SENTRY_TEST",
  "OPS_TOKEN",
  "TICK_HEARTBEAT_URL",
  "CONTACT_EMAIL",
  "ADMIN_EMAILS",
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
  APP_URL: optional(z.string().regex(/^https?:\/\//, "must start with http:// or https://")),
  RESEND_API_KEY: optional(z.string()),
  EMAIL_FROM: optional(z.string()),
  GOOGLE_CLIENT_ID: optional(z.string()),
  GOOGLE_CLIENT_SECRET: optional(z.string()),
  GIT_COMMIT: optional(z.string()),
  RENDER_GIT_COMMIT: optional(z.string()),
  STAGING_YEAR_INTERVAL_MINUTES: optional(z.coerce.number().int().min(1).max(1440)),
  // http is allowed only on this machine, for trying error tracking locally.
  SENTRY_DSN: optional(
    z
      .string()
      .regex(
        /^(https:\/\/|http:\/\/[^@/]*@(localhost|127\.0\.0\.1)[:/])/,
        "must start with https://",
      ),
  ),
  SENTRY_TEST: optional(z.enum(["0", "1"])),
  OPS_TOKEN: optional(z.string().min(24, "must be at least 24 characters")),
  TICK_HEARTBEAT_URL: optional(z.string().regex(/^https:\/\//, "must start with https://")),
  // API only: the email addresses that may open the admin window, separated by
  // commas. Blank means nobody can.
  ADMIN_EMAILS: optional(z.string()),
  // Shown on the privacy and terms pages as where to write. Not a secret.
  CONTACT_EMAIL: optional(z.email("must be an email address")),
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
  /**
   * Public address of the web app, with no trailing slash. Sign-in links and the
   * Google redirect are built from it, never from a request header. Null when it
   * is not configured, which switches sign-in off.
   */
  appUrl: string | null;
  /** Email sign-in. Null until RESEND_API_KEY and EMAIL_FROM are both set. */
  email: { resendApiKey: string; from: string } | null;
  /** Google sign-in. Null until both Google variables are set. */
  google: { clientId: string; clientSecret: string } | null;
  /** Where errors are reported (Sentry). Null: errors only go to the logs. */
  sentryDsn: string | null;
  /** Send one test error to Sentry on every worker run. For checking the setup; turn off after. */
  sentryTest: boolean;
  /**
   * The secret that unlocks the operations endpoints (the deliberate test error).
   * Null switches them off: they answer 404.
   */
  opsToken: string | null;
  /**
   * Pinged by the worker each time a year finishes, and at `/fail` when one
   * fails. A monitor (Better Stack) alerts when the ping does not come.
   */
  tickHeartbeatUrl: string | null;
  /** Who may open the admin window, lowercased. Empty means nobody. */
  adminEmails: readonly string[];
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
    // Sign-in settings are optional everywhere. A method whose settings are
    // missing is switched off; nothing fails to start.
    appUrl:
      (raw.APP_URL ?? (local ? LOCAL_DEFAULTS.APP_URL : undefined))?.replace(/\/+$/, "") ?? null,
    email:
      raw.RESEND_API_KEY && raw.EMAIL_FROM
        ? { resendApiKey: raw.RESEND_API_KEY, from: raw.EMAIL_FROM }
        : null,
    google:
      raw.GOOGLE_CLIENT_ID && raw.GOOGLE_CLIENT_SECRET
        ? { clientId: raw.GOOGLE_CLIENT_ID, clientSecret: raw.GOOGLE_CLIENT_SECRET }
        : null,
    sentryDsn: raw.SENTRY_DSN ?? null,
    sentryTest: raw.SENTRY_TEST === "1",
    opsToken: raw.OPS_TOKEN ?? null,
    tickHeartbeatUrl: raw.TICK_HEARTBEAT_URL?.replace(/\/+$/, "") ?? null,
    adminEmails: (raw.ADMIN_EMAILS ?? "")
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean),
  });
}

export interface WebEnv {
  appEnv: AppEnv;
  apiUrl: string;
  gitCommit: string;
  /** Where the web server reports errors (Sentry). Null: logs only. */
  sentryDsn: string | null;
  /** Unlocks the deliberate test error page. Null: the page is not there. */
  opsToken: string | null;
  /** Where the privacy and terms pages say to write. Null until it is set. */
  contactEmail: string | null;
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
    sentryDsn: raw.SENTRY_DSN ?? null,
    opsToken: raw.OPS_TOKEN ?? null,
    contactEmail: raw.CONTACT_EMAIL ?? null,
  });
}
