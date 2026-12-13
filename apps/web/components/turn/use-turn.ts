"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { ActionRequest, SubmittedAction, Turn } from "../../lib/turn";

/** Why a turn could not be loaded or saved. */
export class TurnError extends Error {
  constructor(
    readonly kind: "signed_out" | "no_character" | "resolving" | "refused" | "failed",
    message: string,
  ) {
    super(message);
    this.name = "TurnError";
  }
}

export interface LoadedTurn {
  turn: Turn;
  /**
   * Server time minus this device's time, in milliseconds, measured when the
   * response arrived. Adding it to the device clock gives server time, so the
   * countdown is right even when the device clock is wrong.
   */
  clockOffsetMs: number;
}

export const TURN_KEY = ["turn"] as const;

async function readError(response: Response, fallback: string): Promise<TurnError> {
  const body = (await response.json().catch(() => null)) as { message?: string } | null;
  const message = body?.message ?? fallback;
  if (response.status === 401) return new TurnError("signed_out", message);
  if (response.status === 404) return new TurnError("no_character", message);
  if (response.status === 409) return new TurnError("resolving", message);
  if (response.status === 422 || response.status === 400) return new TurnError("refused", message);
  return new TurnError("failed", fallback);
}

async function fetchTurn(): Promise<LoadedTurn> {
  let response: Response;
  try {
    response = await fetch("/api/me/turn", { cache: "no-store" });
  } catch {
    throw new TurnError("failed", "Could not reach the server. Check your connection.");
  }
  const receivedAt = Date.now();
  if (!response.ok) throw await readError(response, "Your turn could not be loaded.");
  const turn = (await response.json()) as Turn;
  return { turn, clockOffsetMs: Date.parse(turn.server_now) - receivedAt };
}

async function putAction(request: ActionRequest): Promise<{ action: SubmittedAction }> {
  let response: Response;
  try {
    response = await fetch("/api/me/action", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request),
    });
  } catch {
    throw new TurnError("failed", "Could not reach the server. Your choice was not saved.");
  }
  if (!response.ok) throw await readError(response, "Your choice could not be saved.");
  return (await response.json()) as { action: SubmittedAction };
}

async function putBriefingSeen(): Promise<void> {
  const response = await fetch("/api/me/briefing-seen", { method: "PUT" });
  if (!response.ok) throw await readError(response, "Could not continue. Try again.");
}

/**
 * The player's turn: loads it, keeps it fresh, and saves their choice.
 *
 * - Refetches when the server announces a resolved year, so yesterday's turn is
 *   never shown after midnight.
 * - Saving shows the new choice at once and puts the old one back if the server
 *   refuses it.
 */
export function useTurn() {
  const client = useQueryClient();

  const query = useQuery<LoadedTurn, TurnError>({
    queryKey: TURN_KEY,
    queryFn: fetchTurn,
    retry: (failures, error) => error.kind === "failed" && failures < 2,
    // While the year is resolving, look again now and then in case the event is missed.
    refetchInterval: (state) => (state.state.data?.turn.resolving ? 15_000 : false),
  });

  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const events = new EventSource("/api/events");
    const refresh = () => void client.invalidateQueries({ queryKey: TURN_KEY });
    events.addEventListener("year-resolved", refresh);
    return () => {
      events.removeEventListener("year-resolved", refresh);
      events.close();
    };
  }, [client]);

  const submit = useMutation<
    { action: SubmittedAction },
    TurnError,
    ActionRequest,
    { previous: LoadedTurn | undefined }
  >({
    mutationFn: putAction,
    onMutate: async (request) => {
      await client.cancelQueries({ queryKey: TURN_KEY });
      const previous = client.getQueryData<LoadedTurn>(TURN_KEY);
      if (previous) {
        const option = previous.turn.actions.find(
          (entry) => entry.action_type === request.action_type,
        );
        const now = new Date().toISOString();
        client.setQueryData<LoadedTurn>(TURN_KEY, {
          ...previous,
          turn: {
            ...previous.turn,
            action: {
              action_type: request.action_type,
              label: option?.label ?? request.action_type,
              dilemma_answer: request.dilemma_answer ?? null,
              target_project_id: request.target_project_id ?? null,
              target_region_id: request.target_region_id ?? null,
              target_skill_id: request.target_skill_id ?? null,
              learn_mode: request.learn_mode ?? null,
              submitted_at: previous.turn.action?.submitted_at ?? now,
              updated_at: now,
            },
          },
        });
      }
      return { previous };
    },
    onError: (_error, _request, context) => {
      // Put back what was there: a failed save must never look like a saved one.
      if (context?.previous) client.setQueryData(TURN_KEY, context.previous);
    },
    onSuccess: ({ action }) => {
      const current = client.getQueryData<LoadedTurn>(TURN_KEY);
      if (current) {
        client.setQueryData<LoadedTurn>(TURN_KEY, {
          ...current,
          turn: {
            ...current.turn,
            action,
            // Submitting anything clears the missed-turn count.
            character: { ...current.turn.character, missed_turns: 0 },
            missed_turn_multiplier: 1,
          },
        });
      }
    },
    onSettled: () => void client.invalidateQueries({ queryKey: TURN_KEY }),
  });

  const dismissBriefing = useMutation<void, TurnError>({
    mutationFn: putBriefingSeen,
    onSuccess: () => {
      const current = client.getQueryData<LoadedTurn>(TURN_KEY);
      if (current) {
        client.setQueryData<LoadedTurn>(TURN_KEY, {
          ...current,
          turn: { ...current.turn, briefing_seen: true },
        });
      }
    },
  });

  return { query, submit, dismissBriefing };
}
