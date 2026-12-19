import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ENV_EXAMPLE_NAMES,
  EnvError,
  LOCAL_DEFAULTS,
  RESOLVE_CRON_UTC,
  RESOLVE_MINUTE_UTC,
  WORKER_CRON_INTERVAL_MINUTES,
  WORKER_CRON_UTC,
  isYearDue,
  loadEnv,
  loadWebEnv,
  nextDeadline,
  yearDeadline,
} from "./index";

const repoFile = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../../../${name}`, import.meta.url)), "utf8");

describe("deadline", () => {
  it("is 00:00 UTC", () => {
    expect(RESOLVE_CRON_UTC).toBe("0 0 * * *");
  });

  it("returns the coming midnight UTC", () => {
    expect(nextDeadline(new Date("2026-03-08T06:59:00-05:00")).toISOString()).toBe(
      "2026-03-09T00:00:00.000Z",
    );
  });

  it("moves to the following day when called exactly at the deadline", () => {
    expect(nextDeadline(new Date("2026-03-09T00:00:00Z")).toISOString()).toBe(
      "2026-03-10T00:00:00.000Z",
    );
  });

  it("is a minute at which the production worker is invoked, per render.yaml", () => {
    const blueprint = repoFile("render.yaml");
    const production = blueprint.slice(blueprint.indexOf("- name: production"));
    expect(production).toContain(`schedule: "${WORKER_CRON_UTC}"`);
    expect(WORKER_CRON_UTC).toBe("*/5 * * * *");
    expect(RESOLVE_MINUTE_UTC % WORKER_CRON_INTERVAL_MINUTES).toBe(0);
  });
});

describe("loadEnv", () => {
  it("falls back to the docker-compose services in development", () => {
    const env = loadEnv({});
    expect(env.appEnv).toBe("development");
    expect(env.databaseUrl).toBe(LOCAL_DEFAULTS.DATABASE_URL);
    expect(env.redisUrl).toBe(LOCAL_DEFAULTS.REDIS_URL);
    expect(env.apiPort).toBe(4000);
  });

  it("treats blank values as unset", () => {
    expect(loadEnv({ DATABASE_URL: "", GIT_COMMIT: " " }).gitCommit).toBe("unknown");
  });

  it("requires connection strings outside local environments and names every one missing", () => {
    expect(() => loadEnv({ APP_ENV: "production" })).toThrowError(EnvError);
    expect(() => loadEnv({ APP_ENV: "production" })).toThrowError(/DATABASE_URL[\s\S]*REDIS_URL/);
  });

  it("never puts a value in the error message", () => {
    const rejected = "mysql://internal-host.example/private-db";
    try {
      loadEnv({ DATABASE_URL: rejected });
      expect.unreachable();
    } catch (error) {
      expect(String(error)).toContain("DATABASE_URL");
      expect(String(error)).not.toContain("internal-host");
    }
  });

  it("prefers GIT_COMMIT, then the platform's commit", () => {
    expect(loadEnv({ GIT_COMMIT: "abc", RENDER_GIT_COMMIT: "def" }).gitCommit).toBe("abc");
    expect(loadEnv({ RENDER_GIT_COMMIT: "def" }).gitCommit).toBe("def");
  });

  it("uses the platform PORT when API_PORT is not set", () => {
    expect(loadEnv({ PORT: "10000" }).apiPort).toBe(10000);
  });

  it("applies STAGING_YEAR_INTERVAL_MINUTES on staging only", () => {
    const base = {
      DATABASE_URL: "postgres://u:p@h/d",
      REDIS_URL: "rediss://h:6379",
      STAGING_YEAR_INTERVAL_MINUTES: "10",
    };
    expect(loadEnv({ ...base, APP_ENV: "staging" }).yearIntervalMinutes).toBe(10);
    expect(loadEnv({ ...base, APP_ENV: "production" }).yearIntervalMinutes).toBeNull();
    expect(loadEnv({ ...base, APP_ENV: "development" }).yearIntervalMinutes).toBeNull();
  });
});

describe("sign-in settings", () => {
  const hosted = { DATABASE_URL: "postgres://u:p@h/d", REDIS_URL: "rediss://h:6379" };

  it("defaults the app URL locally and leaves both sign-in methods off", () => {
    const env = loadEnv({});
    expect(env.appUrl).toBe("http://localhost:3000");
    expect(env.email).toBeNull();
    expect(env.google).toBeNull();
  });

  it("starts in staging with no sign-in settings at all, with sign-in switched off", () => {
    const env = loadEnv({ ...hosted, APP_ENV: "staging" });
    expect(env.appUrl).toBeNull();
    expect(env.email).toBeNull();
    expect(env.google).toBeNull();
  });

  it("switches a method on only when both of its settings are present", () => {
    const base = { ...hosted, APP_ENV: "staging", APP_URL: "https://play.example.com/" };
    expect(loadEnv({ ...base, RESEND_API_KEY: "key" }).email).toBeNull();
    expect(loadEnv({ ...base, RESEND_API_KEY: "key", EMAIL_FROM: "Civ <a@b.c>" }).email).toEqual({
      resendApiKey: "key",
      from: "Civ <a@b.c>",
    });
    expect(loadEnv({ ...base, GOOGLE_CLIENT_ID: "id" }).google).toBeNull();
    expect(loadEnv({ ...base, GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "s" }).google).toEqual({
      clientId: "id",
      clientSecret: "s",
    });
    expect(loadEnv(base).appUrl).toBe("https://play.example.com");
  });
});

describe("loadWebEnv", () => {
  it("builds the API URL from the internal host and port on the platform", () => {
    const env = loadWebEnv({ APP_ENV: "staging", API_INTERNAL_HOSTPORT: "civ-staging-api:10000" });
    expect(env.apiUrl).toBe("http://civ-staging-api:10000");
  });

  it("requires an API URL outside local environments", () => {
    expect(() => loadWebEnv({ APP_ENV: "production" })).toThrowError(/API_URL/);
  });
});

describe("isYearDue", () => {
  const at = (iso: string) => new Date(iso);
  const started = at("2026-03-08T00:00:40Z");

  it("is due once the deadline has passed, and not before", () => {
    const options = { appEnv: "production", yearIntervalMinutes: 10 } as const;
    expect(isYearDue(at("2026-03-08T23:59:59Z"), started, options).due).toBe(false);
    expect(isYearDue(at("2026-03-09T00:00:00Z"), started, options).due).toBe(true);
    expect(isYearDue(at("2026-03-09T00:00:05Z"), started, options).due).toBe(true);
  });

  it("is still due hours late, so a worker that was down catches up", () => {
    const options = { appEnv: "production", yearIntervalMinutes: null } as const;
    expect(isYearDue(at("2026-03-09T06:00:00Z"), started, options).due).toBe(true);
    // Resolved at 06:00, the next year is due at the next midnight, not a day after that.
    const resolvedLate = at("2026-03-09T06:00:10Z");
    expect(isYearDue(at("2026-03-09T23:59:00Z"), resolvedLate, options).due).toBe(false);
    expect(isYearDue(at("2026-03-10T00:00:00Z"), resolvedLate, options).due).toBe(true);
  });

  it("follows the interval on staging when one is set", () => {
    const options = { appEnv: "staging", yearIntervalMinutes: 10 } as const;
    const begun = at("2026-03-09T12:10:04Z");
    expect(isYearDue(at("2026-03-09T12:19:00Z"), begun, options).due).toBe(false);
    expect(isYearDue(at("2026-03-09T12:20:00Z"), begun, options).due).toBe(true);
  });

  it("is always due in development, and when forced", () => {
    const early = at("2026-03-08T00:01:00Z");
    expect(
      isYearDue(early, started, { appEnv: "development", yearIntervalMinutes: null }).due,
    ).toBe(true);
    expect(
      isYearDue(early, started, { appEnv: "production", yearIntervalMinutes: null, force: true })
        .due,
    ).toBe(true);
  });
});

describe("yearDeadline", () => {
  const at = (iso: string) => new Date(iso);

  it("is the next 00:00 UTC after the year began", () => {
    const options = { appEnv: "production", yearIntervalMinutes: null } as const;
    expect(yearDeadline(at("2026-05-01T00:00:40Z"), options)).toEqual(at("2026-05-02T00:00:00Z"));
    expect(yearDeadline(at("2026-05-01T23:59:59Z"), options)).toEqual(at("2026-05-02T00:00:00Z"));
    // A year that began exactly at midnight closes a full day later.
    expect(yearDeadline(at("2026-05-01T00:00:00Z"), options)).toEqual(at("2026-05-02T00:00:00Z"));
  });

  it("follows the staging interval when one is set, and only on staging", () => {
    const staging = { appEnv: "staging", yearIntervalMinutes: 10 } as const;
    expect(yearDeadline(at("2026-05-01T12:10:05Z"), staging)).toEqual(at("2026-05-01T12:20:00Z"));
    expect(yearDeadline(at("2026-05-01T12:10:00Z"), staging)).toEqual(at("2026-05-01T12:20:00Z"));
    expect(
      yearDeadline(at("2026-05-01T12:10:05Z"), { appEnv: "staging", yearIntervalMinutes: null }),
    ).toEqual(at("2026-05-02T00:00:00Z"));
  });
});

describe(".env.example", () => {
  it("lists exactly the variables a developer may set, with no secret values", () => {
    const lines = repoFile(".env.example")
      .split("\n")
      .filter((line) => line.trim() !== "" && !line.startsWith("#"));
    const names = lines.map((line) => line.slice(0, line.indexOf("=")));
    expect([...names].sort()).toEqual([...ENV_EXAMPLE_NAMES].sort());

    // Only blanks or the public local docker-compose defaults may appear as values.
    const allowed = new Set<string>(["", "development", "4000", ...Object.values(LOCAL_DEFAULTS)]);
    for (const line of lines) {
      expect(allowed.has(line.slice(line.indexOf("=") + 1))).toBe(true);
    }
  });
});

describe("monitoring settings", () => {
  it("are all off when unset", () => {
    const env = loadEnv({});
    expect(env.sentryDsn).toBeNull();
    expect(env.sentryTest).toBe(false);
    expect(env.opsToken).toBeNull();
    expect(env.tickHeartbeatUrl).toBeNull();
    expect(loadWebEnv({}).sentryDsn).toBeNull();
    expect(loadWebEnv({}).opsToken).toBeNull();
  });

  it("read the error tracking address, test switch, ops token and heartbeat address", () => {
    const env = loadEnv({
      SENTRY_DSN: "https://key@o1.ingest.sentry.io/2",
      SENTRY_TEST: "1",
      OPS_TOKEN: "x".repeat(32),
      TICK_HEARTBEAT_URL: "https://uptime.betterstack.com/api/v1/heartbeat/abc/",
    });
    expect(env.sentryDsn).toBe("https://key@o1.ingest.sentry.io/2");
    expect(env.sentryTest).toBe(true);
    expect(env.opsToken).toBe("x".repeat(32));
    expect(env.tickHeartbeatUrl).toBe("https://uptime.betterstack.com/api/v1/heartbeat/abc");
  });

  it("refuse an insecure address, except on this machine, and a short ops token", () => {
    expect(() => loadEnv({ SENTRY_DSN: "http://key@sentry.example.com/2" })).toThrowError(
      /SENTRY_DSN/,
    );
    expect(loadEnv({ SENTRY_DSN: "http://key@127.0.0.1:9000/2" }).sentryDsn).toBe(
      "http://key@127.0.0.1:9000/2",
    );
    expect(() => loadEnv({ TICK_HEARTBEAT_URL: "http://example.com/x" })).toThrowError(
      /TICK_HEARTBEAT_URL/,
    );
    expect(() => loadEnv({ OPS_TOKEN: "short" })).toThrowError(/OPS_TOKEN/);
  });

  it("reads the admin addresses as a tidy, lowercased list, and nobody when blank", () => {
    expect(loadEnv({}).adminEmails).toEqual([]);
    expect(loadEnv({ ADMIN_EMAILS: "  " }).adminEmails).toEqual([]);
    expect(
      loadEnv({ ADMIN_EMAILS: " Boss@Example.com , second@example.com,, " }).adminEmails,
    ).toEqual(["boss@example.com", "second@example.com"]);
  });
});
