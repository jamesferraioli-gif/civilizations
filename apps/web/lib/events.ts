/**
 * One connection to the server's event stream for the whole page, however many
 * panels listen. It opens with the first listener and closes with the last.
 */
export interface ServerEvent {
  type: "year-resolved" | "world-ended";
  year: number | null;
}

type Listener = (event: ServerEvent) => void;

const listeners = new Set<Listener>();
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

/** Starts listening. Returns the function that stops. */
export function subscribeToEvents(listener: Listener): () => void {
  listeners.add(listener);
  if (!source && typeof EventSource !== "undefined") {
    // The browser reconnects by itself if the stream drops.
    source = new EventSource("/api/events");
    source.addEventListener("year-resolved", (message) => emit("year-resolved", message));
    source.addEventListener("world-ended", (message) => emit("world-ended", message));
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      source?.close();
      source = null;
    }
  };
}

/** How many connections are open: 0 or 1. For tests. */
export const openConnections = () => (source ? 1 : 0);
