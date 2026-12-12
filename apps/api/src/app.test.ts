import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "./app";
import { pingRedis } from "./redis-ping";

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
      redis: { ok: null },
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
      redis: { ok: null },
      ruleset: { version: null },
    });
    expect(asked).toBe(false);
    await app.close();
  });
});

describe("Redis in the health check", () => {
  it("reports whether Redis answers, without changing the status: nothing uses it yet", async () => {
    for (const redis of [true, false]) {
      const app = buildApp({
        commit: "abc1234",
        checkDatabase: async () => true,
        rulesetVersion: async () => 1,
        checkRedis: async () => redis,
      });
      const response = await app.inject({ method: "GET", url: "/health" });
      expect(response.statusCode).toBe(200);
      expect(response.json().redis).toEqual({ ok: redis });
      await app.close();
    }
  });

  it("answers at /api/health too, the address the web app passes on", async () => {
    const app = buildApp({
      commit: "c",
      checkDatabase: async () => true,
      rulesetVersion: async () => 1,
    });
    expect((await app.inject({ url: "/api/health" })).json()).toMatchObject({
      status: "ok",
      commit: "c",
    });
    await app.close();
  });
});

describe("pinging Redis", () => {
  const servers: net.Server[] = [];
  afterEach(() => servers.splice(0).forEach((server) => server.close()));

  /** A stand-in Redis that answers every command with the given lines, in order. */
  async function fakeRedis(answers: string[]) {
    const heard: string[] = [];
    const server = net.createServer((socket) => {
      socket.on("data", (chunk) => {
        heard.push(chunk.toString());
        socket.write(answers.map((line) => `${line}\r\n`).join(""));
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return { port: (server.address() as net.AddressInfo).port, heard };
  }

  it("is true when PING gets PONG", async () => {
    const { port } = await fakeRedis(["+PONG"]);
    expect(await pingRedis(`redis://127.0.0.1:${port}`)).toBe(true);
  });

  it("signs in first when the address holds a password", async () => {
    const { port, heard } = await fakeRedis(["+OK", "+PONG"]);
    expect(await pingRedis(`redis://default:s3cret@127.0.0.1:${port}`)).toBe(true);
    expect(heard.join("")).toContain("AUTH");
    expect(heard.join("")).toContain("s3cret");
  });

  it("is false for a wrong password, a closed port, or no answer in time", async () => {
    const { port } = await fakeRedis(["-WRONGPASS invalid password"]);
    expect(await pingRedis(`redis://default:nope@127.0.0.1:${port}`)).toBe(false);
    expect(await pingRedis("redis://127.0.0.1:1")).toBe(false);
    const silent = net.createServer(() => undefined);
    servers.push(silent);
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
    const quiet = (silent.address() as net.AddressInfo).port;
    expect(await pingRedis(`redis://127.0.0.1:${quiet}`, 200)).toBe(false);
  });
});

describe("error tracking and the deliberate test error", () => {
  const TOKEN = "a-long-ops-token-for-testing-only";

  it("sends server errors to error tracking, and not refused requests", async () => {
    const reported: string[] = [];
    const app = buildApp({
      commit: "c",
      checkDatabase: async () => true,
      rulesetVersion: async () => 1,
      opsToken: TOKEN,
      reportError: (error) => reported.push(error.message),
    });
    const response = await app.inject({
      method: "POST",
      url: "/ops/sentry-test",
      headers: { "x-ops-token": TOKEN },
    });
    expect(response.statusCode).toBe(500);
    expect(reported).toEqual(["Sentry test error from the API (POST /ops/sentry-test)"]);
    await app.inject({ url: "/no/such/page" });
    expect(reported).toHaveLength(1);
    await app.close();
  });

  it("does not exist without the right token, or with no token set", async () => {
    const withToken = buildApp({
      commit: "c",
      checkDatabase: async () => true,
      rulesetVersion: async () => 1,
      opsToken: TOKEN,
    });
    for (const headers of [{}, { "x-ops-token": "wrong" }, { "x-ops-token": `${TOKEN}x` }]) {
      expect(
        (await withToken.inject({ method: "POST", url: "/ops/sentry-test", headers })).statusCode,
      ).toBe(404);
    }
    await withToken.close();
    const without = buildApp({
      commit: "c",
      checkDatabase: async () => true,
      rulesetVersion: async () => 1,
    });
    expect(
      (
        await without.inject({
          method: "POST",
          url: "/ops/sentry-test",
          headers: { "x-ops-token": TOKEN },
        })
      ).statusCode,
    ).toBe(404);
    await without.close();
  });
});
