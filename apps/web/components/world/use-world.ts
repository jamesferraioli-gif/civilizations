"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect } from "react";

/** A failed request, with the status and any `state` the API gave. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly state: string | null,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export interface Loaded<T> {
  data: T;
  /** Server time minus device time, measured when the response arrived. */
  clockOffsetMs: number;
}

async function getJson<T extends { server_now: string }>(url: string): Promise<Loaded<T>> {
  let response: Response;
  try {
    response = await fetch(url, { cache: "no-store" });
  } catch {
    throw new ApiError(0, null, "Could not reach the server. Check your connection.");
  }
  const receivedAt = Date.now();
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      message?: string;
      state?: string;
    } | null;
    throw new ApiError(response.status, body?.state ?? null, body?.message ?? "Could not load.");
  }
  const data = (await response.json()) as T;
  return { data, clockOffsetMs: Date.parse(data.server_now) - receivedAt };
}

/** Calls `onResolved` whenever the server announces that a year has been resolved. */
export function useYearResolved(onResolved: () => void) {
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const events = new EventSource("/api/events");
    events.addEventListener("year-resolved", onResolved);
    return () => {
      events.removeEventListener("year-resolved", onResolved);
      events.close();
    };
  }, [onResolved]);
}

/**
 * Loads one of the world endpoints and keeps it fresh: again whenever a year
 * resolves, and every 15 seconds while the year is resolving in case the
 * announcement is missed.
 */
export function useWorldQuery<T extends { server_now: string; resolving: boolean }>(
  name: string,
  url: string,
) {
  const client = useQueryClient();
  const query = useQuery<Loaded<T>, ApiError>({
    queryKey: [name],
    queryFn: () => getJson<T>(url),
    retry: (failures, error) => (error.status === 0 || error.status >= 500) && failures < 2,
    refetchInterval: (state) => (state.state.data?.data.resolving ? 15_000 : false),
  });
  const reload = useCallback(
    () => void client.invalidateQueries({ queryKey: [name] }),
    [client, name],
  );
  useYearResolved(reload);
  return query;
}
