import { describe, expect, it } from "vitest";
import { buildApp } from "./app";

describe("GET /health", () => {
  it("returns 200 with the commit hash, a database ok flag and the ruleset version", async () => {
    const app = buildApp({
      commit: "abc1234",
      checkDatabase: async () => true,
      rulesetVersion: async () => 3,
    });
    const response = await app.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: "ok",
      commit: "abc1234",
      database: { ok: true },
      ruleset: { version: 3 },
    });
    await app.close();
  });

  it("stays 200 when no ruleset loads, and reports the version as null", async () => {
    const app = buildApp({
      commit: "abc1234",
      checkDatabase: async () => true,
      rulesetVersion: async () => null,
    });
    const response = await app.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json().ruleset).toEqual({ version: null });
    await app.close();
  });

  it("returns 503 when the database is unreachable, without asking for the ruleset", async () => {
    let asked = false;
    const app = buildApp({
      commit: "abc1234",
      checkDatabase: async () => false,
      rulesetVersion: async () => {
        asked = true;
        return 1;
      },
    });
    const response = await app.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      status: "degraded",
      commit: "abc1234",
      database: { ok: false },
      ruleset: { version: null },
    });
    expect(asked).toBe(false);
    await app.close();
  });
});
