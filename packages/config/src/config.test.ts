import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ENV_EXAMPLE_NAMES,
  EnvError,
  LOCAL_DEFAULTS,
  RESOLVE_CRON_UTC,
  decideRun,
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

  it("matches the production cron schedule in render.yaml", () => {
    const blueprint = repoFile("render.yaml");
    const production = blueprint.slice(blueprint.indexOf("- name: production"));
    expect(production).toContain(`schedule: "${RESOLVE_CRON_UTC}"`);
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

describe("decideRun", () => {
  const at = (iso: string) => new Date(iso);

  it("runs every production invocation, even a late one, and ignores the interval", () => {
    const options = { appEnv: "production", yearIntervalMinutes: null } as const;
    expect(decideRun(at("2026-03-09T00:00:05Z"), options).due).toBe(true);
    expect(decideRun(at("2026-03-09T00:07:00Z"), options).due).toBe(true);
  });

  it("runs every tenth minute on staging when the interval is 10", () => {
    const options = { appEnv: "staging", yearIntervalMinutes: 10 } as const;
    const due = [];
    for (let minute = 0; minute < 60; minute++) {
      const time = at(`2026-03-09T14:${String(minute).padStart(2, "0")}:20Z`);
      if (decideRun(time, options).due) due.push(minute);
    }
    expect(due).toEqual([0, 10, 20, 30, 40, 50]);
  });

  it("runs only in the deadline minute on staging with no interval", () => {
    const options = { appEnv: "staging", yearIntervalMinutes: null } as const;
    expect(decideRun(at("2026-03-09T00:00:30Z"), options).due).toBe(true);
    expect(decideRun(at("2026-03-09T00:01:00Z"), options).due).toBe(false);
    expect(decideRun(at("2026-03-09T12:00:00Z"), options).due).toBe(false);
  });

  it("always runs when forced", () => {
    const options = { appEnv: "staging", yearIntervalMinutes: null, force: true } as const;
    expect(decideRun(at("2026-03-09T12:34:00Z"), options).due).toBe(true);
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
