import type { ChronicleEntry } from "./chronicle";

/**
 * One connection to the server's event stream for the whole page, however many
 * panels listen. It opens with the first listener and closes with the last.
 *
 * The browser reconnects by itself if the stream drops, and tells the server
 * the last chronicle entry it saw, so nothing written in between is missed.
 */
export interface ServerEvent {
  type: "year-resolved" | "world-ended";
  year: number | null;
}

/** What a follower is told about a lineage they follow. Public facts only. */
export type FollowedEvent =
  | {
      type: "death";
      lineage_id: number;
      name: string;
      cause: string;
      age: number | null;
      year: number;
    }
  | {
      type: "record";
      lineage_id: number;
      name: string;
      year: number;
      years: number;
      region_id: number;
      region_name: string;
      skill: string | null;
      skill_level: number | null;
      lives: number;
      longest_life: number;
    };

export type FeedEvent =
  | { type: "chronicle"; entry: ChronicleEntry }
  | { type: "followed"; followed: FollowedEvent }
  /** The stream is open, or open again after a drop. */
  | { type: "connected" }
  | { type: "disconnected" };

type Listener = (event: ServerEvent) => void;
type FeedListener = (event: FeedEvent) => void;

const listeners = new Set<Listener>();
const feedListeners = new Set<FeedListener>();
let source: EventSource | null = null;

function emit(type: ServerEvent["type"], message: MessageEvent) {
  let year: number | null = null;
  try {
    const data = JSON.parse(String(message.data)) as { year?: number; last_year?: number };
    year = data.year ?? data.last_year ?? null;
  } catch {
    // An event with no readable body still says that something happened.
  }
  for (const listener of [...listeners]) listener({ type, year });
}

/**
 * The latest entries and news, kept while the connection is open, so a feed
 * opened a moment after a year resolved still shows that year.
 */
const RECENT_MAX = 100;
let recent: FeedEvent[] = [];

const tell = (event: FeedEvent) => {
  if (event.type === "chronicle" || event.type === "followed") {
    recent = [...recent, event].slice(-RECENT_MAX);
  }
  for (const listener of [...feedListeners]) listener(event);
};

function parsed<T>(message: MessageEvent): T | null {
  try {
    return JSON.parse(String(message.data)) as T;
  } catch {
    return null;
  }
}

function open() {
  if (source || typeof EventSource === "undefined") return;
  source = new EventSource("/api/events");
  source.addEventListener("year-resolved", (message) => emit("year-resolved", message));
  source.addEventListener("world-ended", (message) => emit("world-ended", message));
  source.addEventListener("hello", () => tell({ type: "connected" }));
  source.addEventListener("chronicle", (message) => {
    const entry = parsed<ChronicleEntry>(message);
    if (entry) tell({ type: "chronicle", entry });
  });
  source.addEventListener("followed", (message) => {
    const followed = parsed<FollowedEvent>(message);
    if (followed) tell({ type: "followed", followed });
  });
  source.addEventListener("error", () => tell({ type: "disconnected" }));
}

function closeIfUnused() {
  if (listeners.size === 0 && feedListeners.size === 0) {
    source?.close();
    source = null;
    recent = [];
  }
}

/** Starts listening for resolved years. Returns the function that stops. */
export function subscribeToEvents(listener: Listener): () => void {
  listeners.add(listener);
  open();
  return () => {
    listeners.delete(listener);
    closeIfUnused();
  };
}

/** Starts listening for chronicle entries and news of followed lineages. Returns the function that stops. */
export function subscribeToFeed(listener: FeedListener): () => void {
  feedListeners.add(listener);
  open();
  for (const event of recent) listener(event);
  return () => {
    feedListeners.delete(listener);
    closeIfUnused();
  };
}

/** How many connections are open: 0 or 1. For tests. */
export const openConnections = () => (source ? 1 : 0);
