import {
  type ChronicleRow,
  type Database,
  type YearResolvedEvent,
  loadChronicleAfter,
  loadFollowedIds,
  loadFollowedRecords,
} from "@civ/db";
import type { FastifyInstance } from "fastify";
import { optionalUser } from "../auth/plugin";
import { publicEntry } from "../chronicle/routes";

/** Something that reports each resolved year, once it has been committed. */
export interface YearEventSource {
  /**
   * Starts listening. `onYearResolved` is called for every resolved year.
   * Resolves to a function that stops listening.
   */
  subscribe: (onYearResolved: (event: YearResolvedEvent) => void) => Promise<() => Promise<void>>;
}

export interface EventsDeps {
  source: YearEventSource;
  /** Where the chronicle is read from. Left out, the stream carries no chronicle events. */
  db?: Database;
  /** Seconds between keep-alive comments, so idle connections are not dropped. */
  heartbeatSeconds?: number;
  now?: () => Date;
}

/** The most missed events sent to a reader who comes back. */
export const CATCH_UP_MAX = 200;
/** The most chronicle events sent for one year. A year with more says how many were left out. */
export const YEAR_EVENTS_MAX = 500;

interface Client {
  send: (chunk: string) => void;
  userId: number | null;
}

const frame = (event: string, data: unknown, id?: number) =>
  `${id === undefined ? "" : `id: ${id}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** A death, as told to someone who follows the lineage. Public facts only. */
function followedDeath(entry: ChronicleRow, lineageId: number) {
  const data = entry.data as { lineageName?: unknown; cause?: unknown; age?: unknown };
  return {
    type: "death" as const,
    lineage_id: lineageId,
    name: String(data.lineageName ?? ""),
    cause: String(data.cause ?? "unknown"),
    age: typeof data.age === "number" ? data.age : null,
    year: entry.year,
  };
}

/**
 * GET /api/events: a stream of server-sent events, open to everyone.
 *
 *   hello          first, at once: the stream is open
 *   chronicle      one for each chronicle entry of a year, once the year is saved.
 *                  Its id is the entry's id, so a reader who drops and comes back
 *                  is sent what was missed (up to 200), in order.
 *   followed       for a signed-in reader, about the lineages they follow: a
 *                  death, or the public record of one still living, each year
 *   year-resolved  a year has been resolved and saved
 *   world-ended    the world's last year has been resolved
 *
 * Nothing here says what anyone chose: no action, no dilemma answer, no gold.
 * The worker announces a year through Postgres, which delivers the notice only
 * after the year's transaction has committed.
 */
export function installEvents(app: FastifyInstance, deps: EventsDeps): void {
  const clients = new Set<Client>();
  const heartbeatMs = (deps.heartbeatSeconds ?? 25) * 1000;
  const now = deps.now ?? (() => new Date());
  let stop: (() => Promise<void>) | null = null;

  /** What a resolved year puts on the stream for everyone, and for each follower. */
  async function yearChunks(event: YearResolvedEvent) {
    const all: string[] = [];
    const byUser = new Map<number, string>();
    const db = deps.db;
    if (!db) return { all: "", byUser };

    const entries = await loadChronicleAfter(db, {
      afterId: 0,
      worldId: event.worldId,
      year: event.year,
      limit: YEAR_EVENTS_MAX + 1,
    });
    const sent = entries.slice(0, YEAR_EVENTS_MAX);
    for (const entry of sent) all.push(frame("chronicle", publicEntry(entry), entry.id));
    if (entries.length > YEAR_EVENTS_MAX) {
      all.push(frame("chronicle-more", { year: event.year, shown: YEAR_EVENTS_MAX }));
    }

    const watching = [...new Set([...clients].flatMap((c) => (c.userId ? [c.userId] : [])))];
    const follows = new Map<number, number[]>();
    for (const userId of watching) follows.set(userId, await loadFollowedIds(db, userId));
    const followed = [...new Set([...follows.values()].flat())];
    if (followed.length > 0) {
      const records = await loadFollowedRecords(db, followed);
      const deaths = sent.filter((entry) => entry.kind === "death");
      for (const [userId, ids] of follows) {
        const wanted = new Set(ids);
        const chunks: string[] = [];
        for (const entry of deaths) {
          const lineageId = entry.lineageIds.find((id) => wanted.has(id));
          if (lineageId !== undefined)
            chunks.push(frame("followed", followedDeath(entry, lineageId)));
        }
        for (const record of records) {
          if (!wanted.has(record.lineageId)) continue;
          chunks.push(
            frame("followed", {
              type: "record" as const,
              lineage_id: record.lineageId,
              name: record.name,
              year: event.year,
              years: record.years,
              region_id: record.regionId,
              region_name: record.regionName,
              skill: record.skill,
              skill_level: record.skillLevel,
              lives: record.lives,
              longest_life: record.longestLife,
            }),
          );
        }
        if (chunks.length > 0) byUser.set(userId, chunks.join(""));
      }
    }
    return { all: all.join(""), byUser };
  }

  // One subscription for the whole process, fanned out to every open stream.
  app.addHook("onReady", async () => {
    stop = await deps.source.subscribe((event) => {
      const resolved = frame("year-resolved", {
        year: event.year,
        next_year: event.nextYear,
        ...(event.worldEnded ? { world_ended: true } : {}),
      });
      // A world that ended also sends its own event, for clients that mark the moment.
      const ended = event.worldEnded ? frame("world-ended", { last_year: event.year }) : "";
      void yearChunks(event)
        .catch((error: unknown) => {
          app.log.error({ error }, "events.chronicle_failed");
          return { all: "", byUser: new Map<number, string>() };
        })
        .then(({ all, byUser }) => {
          for (const client of clients) {
            const own = client.userId ? (byUser.get(client.userId) ?? "") : "";
            client.send(all + own + resolved + ended);
          }
        });
    });
  });

  const closers = new Set<() => void>();
  app.addHook("onClose", async () => {
    for (const close of closers) close();
    await stop?.();
  });

  app.get("/api/events", { preHandler: optionalUser }, async (request, reply) => {
    // What the reader saw last: the browser sends it by itself when it reconnects.
    const header = request.headers["last-event-id"];
    const asked = Number(
      (Array.isArray(header) ? header[0] : header) ??
        (request.query as { last_event_id?: string }).last_event_id,
    );
    const lastSeen = Number.isInteger(asked) && asked > 0 ? asked : null;
    const userId = request.user?.id ?? null;

    reply.hijack();
    const stream = reply.raw;
    stream.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      // Tells proxies in front of the API not to hold the stream back.
      "x-accel-buffering": "no",
    });
    stream.write(frame("hello", { server_now: now().toISOString(), signed_in: userId !== null }));

    // Events that arrive while the missed ones are being read wait their turn,
    // so the reader always gets them in order.
    let waiting: string[] | null = lastSeen !== null && deps.db ? [] : null;
    const write = (chunk: string) => {
      if (!stream.writableEnded) stream.write(chunk);
    };
    const client: Client = {
      userId,
      send: (chunk) => (waiting ? void waiting.push(chunk) : write(chunk)),
    };
    const heartbeat = setInterval(() => write(": keep-alive\n\n"), heartbeatMs);
    const close = () => {
      clearInterval(heartbeat);
      clients.delete(client);
      closers.delete(close);
      if (!stream.writableEnded) stream.end();
    };
    clients.add(client);
    closers.add(close);
    request.raw.on("close", close);

    if (waiting && deps.db) {
      try {
        const missed = await loadChronicleAfter(deps.db, {
          afterId: lastSeen!,
          limit: CATCH_UP_MAX,
        });
        const newest = missed[missed.length - 1]?.id ?? lastSeen!;
        write(missed.map((entry) => frame("chronicle", publicEntry(entry), entry.id)).join(""));
        // Anything live that the catch-up already covered is not sent twice.
        for (const chunk of waiting) {
          write(
            chunk
              .split("\n\n")
              .filter((block) => {
                const id = /^id: (\d+)$/m.exec(block)?.[1];
                return block !== "" && (id === undefined || Number(id) > newest);
              })
              .map((block) => `${block}\n\n`)
              .join(""),
          );
        }
      } catch (error) {
        request.log.error({ error }, "events.catch_up_failed");
      }
      waiting = null;
    }
  });
}
