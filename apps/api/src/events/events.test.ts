import type { AddressInfo } from "node:net";
import { YEAR_RESOLVED_CHANNEL, type YearResolvedEvent } from "@civ/db";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import type { FastifyInstance } from "fastify";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../app";

const databaseUrl = process.env.DATABASE_URL;

/** Reads an event stream until `count` events have arrived, or time runs out. */
async function readEvents(response: Response, count: number, timeoutMs = 4000, keepHello = false) {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  const events: { event: string; data: unknown; id?: number }[] = [];
  let buffer = "";
  const deadline = Date.now() + timeoutMs;

  while (events.length < count && Date.now() < deadline) {
    const chunk = await Promise.race([
      reader.read(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), deadline - Date.now())),
    ]);
    if (!chunk || chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    let end: number;
    while ((end = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const event = /^event: (.*)$/m.exec(block)?.[1];
      const id = /^id: (.*)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      // Every stream opens with hello. It has a test of its own; the rest look past it.
      if (event && data && (event !== "hello" || keepHello)) {
        events.push({ event, data: JSON.parse(data), ...(id ? { id: Number(id) } : {}) });
      }
    }
  }
  await reader.cancel();
  return events;
}

describe("GET /api/events", () => {
  let app: FastifyInstance;

  afterEach(async () => {
    await app.close();
  });

  async function start(build: () => FastifyInstance) {
    app = build();
    await app.listen({ host: "127.0.0.1", port: 0 });
    return `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  }

  it("sends year-resolved, with the year number, to every connected client", async () => {
    let emit!: (event: YearResolvedEvent) => void;
    let stopped = false;
    const base = await start(() =>
      buildApp({
        commit: "test",
        checkDatabase: async () => true,
        rulesetVersion: async () => 1,
        events: {
          source: {
            subscribe: async (onYearResolved) => {
              emit = onYearResolved;
              return async () => {
                stopped = true;
              };
            },
          },
        },
      }),
    );

    const first = await fetch(`${base}/api/events`);
    const second = await fetch(`${base}/api/events`);
    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(first.headers.get("cache-control")).toContain("no-cache");

    const reading = Promise.all([readEvents(first, 2), readEvents(second, 2)]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    emit({ worldId: 1, year: 12, nextYear: 13 });
    emit({ worldId: 1, year: 13, nextYear: 14 });

    const expected = [
      { event: "year-resolved", data: { year: 12, next_year: 13 } },
      { event: "year-resolved", data: { year: 13, next_year: 14 } },
    ];
    expect(await reading).toEqual([expected, expected]);

    await app.close();
    expect(stopped).toBe(true);
  });

  it("also sends world-ended when the resolved year was a world's last", async () => {
    let emit!: (event: YearResolvedEvent) => void;
    const base = await start(() =>
      buildApp({
        commit: "test",
        checkDatabase: async () => true,
        rulesetVersion: async () => 1,
        events: {
          source: {
            subscribe: async (onYearResolved) => {
              emit = onYearResolved;
              return async () => {};
            },
          },
        },
      }),
    );
    const response = await fetch(`${base}/api/events`);
    const reading = readEvents(response, 2);
    await new Promise((resolve) => setTimeout(resolve, 100));
    emit({ worldId: 1, year: 61, nextYear: 1, worldEnded: true });

    expect(await reading).toEqual([
      { event: "year-resolved", data: { year: 61, next_year: 1, world_ended: true } },
      { event: "world-ended", data: { last_year: 61 } },
    ]);
  });

  it("is open to signed-out visitors, and is not there when no source is configured", async () => {
    const base = await start(() =>
      buildApp({ commit: "test", checkDatabase: async () => true, rulesetVersion: async () => 1 }),
    );
    expect((await fetch(`${base}/api/events`)).status).toBe(404);
  });
});

describe.skipIf(!isLocalDatabase(databaseUrl))("GET /api/events, fed by the database", () => {
  let database: TestDatabase;
  let app: FastifyInstance;

  beforeAll(async () => {
    database = await createTestDatabase(databaseUrl!, "api_events");
  });

  afterAll(async () => {
    await app?.close();
    await database.destroy();
  });

  it("delivers a year announced in a transaction only once that transaction commits", async () => {
    const listener = postgres(database.url, { max: 1 });
    app = buildApp({
      commit: "test",
      checkDatabase: async () => true,
      rulesetVersion: async () => 1,
      events: {
        source: {
          // The same wiring as the real server.
          subscribe: async (onYearResolved) => {
            await listener.listen(YEAR_RESOLVED_CHANNEL, (payload) =>
              onYearResolved(JSON.parse(payload) as YearResolvedEvent),
            );
            return () => listener.end();
          },
        },
      },
    });
    await app.listen({ host: "127.0.0.1", port: 0 });
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;

    const response = await fetch(`${base}/api/events`);
    const reading = readEvents(response, 1);
    const announce = (year: number) =>
      JSON.stringify({ worldId: 1, year, nextYear: year + 1 } satisfies YearResolvedEvent);

    // Announced, then rolled back: never delivered.
    await database.sql
      .begin(async (tx) => {
        await tx`select pg_notify(${YEAR_RESOLVED_CHANNEL}, ${announce(98)})`;
        throw new Error("rolled back");
      })
      .catch(() => {});
    // Announced and committed: delivered.
    await database.sql.begin(async (tx) => {
      await tx`select pg_notify(${YEAR_RESOLVED_CHANNEL}, ${announce(99)})`;
    });

    expect(await reading).toEqual([{ event: "year-resolved", data: { year: 99, next_year: 100 } }]);
  });
});
