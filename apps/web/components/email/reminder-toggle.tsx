"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

/** The player's own switch for the daily email, in their lineage's window. */
export function ReminderToggle() {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["reminders"],
    queryFn: async () => {
      const response = await fetch("/api/me/reminders", { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load.");
      return (await response.json()) as { enabled: boolean };
    },
  });
  const change = useMutation({
    mutationFn: async (enabled: boolean) => {
      const response = await fetch("/api/me/reminders", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      if (!response.ok) throw new Error("Could not save.");
      return (await response.json()) as { enabled: boolean };
    },
    onSuccess: (data) => client.setQueryData(["reminders"], data),
  });
  if (!query.data) return null;
  const { enabled } = query.data;
  return (
    <div className="mt-4 border-t border-stone-800 pt-4">
      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={enabled}
          disabled={change.isPending}
          onChange={(event) => change.mutate(event.target.checked)}
        />
        <span>
          <span className="text-stone-200">Email me each day</span>
          <span className="block text-xs text-stone-400">
            What happened last year, how the world stands, and buttons to make your move without
            opening the game.
          </span>
        </span>
      </label>
      {change.isError && (
        <p role="alert" className="mt-2 text-xs text-red-300">
          That did not save. Try again.
        </p>
      )}
    </div>
  );
}
