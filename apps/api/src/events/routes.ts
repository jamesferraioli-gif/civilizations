import type { YearResolvedEvent } from "@civ/db";
import type { FastifyInstance } from "fastify";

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
  /** Seconds between keep-alive comments, so idle connections are not dropped. */
  heartbeatSeconds?: number;
}

/**
 * GET /api/events: a stream of server-sent events, open to everyone.
 *
 * One event today: `year-resolved`, sent when a year has been resolved and
 * saved. It carries the year number and nothing about any player, so clients
 * know to fetch the new year's results.
 */
export function installEvents(app: FastifyInstance, deps: EventsDeps): void {
  const clients = new Set<(chunk: string) => void>();
  const heartbeatMs = (deps.heartbeatSeconds ?? 25) * 1000;
  let stop: (() => Promise<void>) | null = null;

  // One subscription for the whole process, fanned out to every open stream.
  app.addHook("onReady", async () => {
    stop = await deps.source.subscribe((event) => {
      const chunk =
        `event: year-resolved\n` +
        `data: ${JSON.stringify({
          year: event.year,
          next_year: event.nextYear,
          ...(event.worldEnded ? { world_ended: true } : {}),
        })}\n\n`;
      // A world that ended also sends its own event, for clients that mark the moment.
      const ended = event.worldEnded
        ? `event: world-ended\ndata: ${JSON.stringify({ last_year: event.year })}\n\n`
        : "";
      for (const send of clients) send(chunk + ended);
    });
  });

  const closers = new Set<() => void>();
  app.addHook("onClose", async () => {
    for (const close of closers) close();
    await stop?.();
  });

  app.get("/api/events", (request, reply) => {
    reply.hijack();
    const stream = reply.raw;
    stream.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      // Tells proxies in front of the API not to hold the stream back.
      "x-accel-buffering": "no",
    });
    stream.write(": connected\n\n");

    const send = (chunk: string) => void stream.write(chunk);
    const heartbeat = setInterval(() => send(": keep-alive\n\n"), heartbeatMs);
    const close = () => {
      clearInterval(heartbeat);
      clients.delete(send);
      closers.delete(close);
      if (!stream.writableEnded) stream.end();
    };
    clients.add(send);
    closers.add(close);
    request.raw.on("close", close);
  });
}
