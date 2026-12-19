"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { LineageCardData } from "../../lib/worldview";

async function send(url: string, method: "POST" | "DELETE", body?: unknown): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      ...(body === undefined
        ? {}
        : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error("Could not reach the server. Check your connection.");
  }
  if (!response.ok) {
    const answer = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new Error(answer?.message ?? "That did not work. Try again.");
  }
  return response.json();
}

const REASON_MAX = 500;

/**
 * Follow and report, under a lineage's public card. Following only changes what
 * the reader is told in the live feed. A signed-out reader is asked to sign in.
 * Nothing is offered on the reader's own lineage.
 */
export function FollowAndReport({ card }: { card: LineageCardData }) {
  const client = useQueryClient();
  const viewer = card.viewer ?? null;
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState("");

  const follow = useMutation<unknown, Error, boolean>({
    mutationFn: (on) => send(`/api/lineages/${card.id}/follow`, on ? "POST" : "DELETE"),
    onSuccess: () => client.invalidateQueries({ queryKey: ["lineage-card", card.id] }),
  });
  const report = useMutation<unknown, Error, string>({
    mutationFn: (text) => send(`/api/lineages/${card.id}/report`, "POST", { reason: text }),
    onSuccess: () => {
      setReporting(false);
      setReason("");
    },
  });

  if (viewer?.own) return null;
  if (!viewer) {
    return (
      <p className="mt-4 border-t border-stone-800 pt-3 text-stone-300">
        <a className="underline" href="/sign-in">
          Sign in
        </a>{" "}
        to follow this lineage.
      </p>
    );
  }

  return (
    <div className="mt-4 space-y-2 border-t border-stone-800 pt-3">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          aria-pressed={viewer.following}
          disabled={follow.isPending}
          onClick={() => follow.mutate(!viewer.following)}
          className={`rounded-md border px-3 py-1.5 font-medium ${
            viewer.following
              ? "border-amber-300 bg-amber-300 text-stone-950"
              : "border-stone-600 hover:border-stone-300"
          }`}
        >
          {viewer.following ? "Following" : "Follow"}
        </button>
        <span className="text-stone-400">
          {viewer.following
            ? "The live feed tells you how each year leaves them."
            : "Hear in the live feed how each year leaves them."}
        </span>
      </div>
      {follow.isError && <p role="alert">{follow.error.message}</p>}

      {report.isSuccess ? (
        <p role="status" className="text-stone-300">
          Reported. Thank you.
        </p>
      ) : reporting ? (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (reason.trim()) report.mutate(reason.trim());
          }}
        >
          <label className="block text-stone-300" htmlFor={`report-${card.id}`}>
            What is wrong with this lineage?
          </label>
          <textarea
            id={`report-${card.id}`}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={REASON_MAX}
            rows={2}
            required
            className="w-full rounded-md border border-stone-700 bg-stone-950 px-2 py-1"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={report.isPending || !reason.trim()}
              className="rounded-md border border-stone-600 px-3 py-1 hover:border-stone-300 disabled:opacity-50"
            >
              Send report
            </button>
            <button
              type="button"
              onClick={() => setReporting(false)}
              className="px-2 py-1 text-stone-400 underline"
            >
              Cancel
            </button>
          </div>
          {report.isError && <p role="alert">{report.error.message}</p>}
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setReporting(true)}
          className="text-stone-400 underline"
        >
          Report this lineage
        </button>
      )}
    </div>
  );
}
