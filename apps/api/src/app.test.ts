import { describe, expect, it } from "vitest";
import { buildApp } from "./app";

describe("GET /health", () => {
  it("returns 200 with the commit hash and a database ok flag", async () => {
    const app = buildApp({ commit: "abc1234", checkDatabase: async () => true });
    const response = await app.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok", commit: "abc1234", database: { ok: true } });
    await app.close();
  });

  it("returns 503 when the database is unreachable", async () => {
    const app = buildApp({ commit: "abc1234", checkDatabase: async () => false });
    const response = await app.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      status: "degraded",
      commit: "abc1234",
      database: { ok: false },
    });
    await app.close();
  });
});
