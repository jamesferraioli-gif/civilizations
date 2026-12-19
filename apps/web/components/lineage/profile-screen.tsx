"use client";

import { useQuery } from "@tanstack/react-query";
import { ReminderToggle } from "../email/reminder-toggle";
import Link from "next/link";
import type { LineageProfile } from "../../lib/skills";
import { DeleteAccount } from "./delete-account";
import { PublicLineageCard } from "./public-lineage-card";

type Loaded =
  { status: "ok"; profile: LineageProfile } | { status: "signed_out" } | { status: "unnamed" };

/** The player's own lineage: its public card, its titles, and what only they can see. */
export function ProfileScreen() {
  const query = useQuery<Loaded>({
    queryKey: ["lineage-profile"],
    queryFn: async () => {
      const response = await fetch("/api/me/lineage", { cache: "no-store" });
      if (response.ok) return { status: "ok", profile: (await response.json()) as LineageProfile };
      if (response.status === 401) return { status: "signed_out" };
      if (response.status === 404) return { status: "unnamed" };
      throw new Error("Could not load.");
    },
  });

  if (query.isError) {
    return (
      <div role="alert" className="space-y-2 py-10 text-center">
        <p className="font-medium">Your lineage could not be loaded.</p>
        <button
          type="button"
          onClick={() => void query.refetch()}
          className="rounded-md border border-stone-700 px-3 py-2 text-sm"
        >
          Try again
        </button>
      </div>
    );
  }
  if (!query.data) {
    return (
      <p role="status" className="py-16 text-center text-stone-400">
        Loading your lineage…
      </p>
    );
  }
  if (query.data.status === "signed_out") {
    return (
      <p className="text-stone-300">
        <Link href="/sign-in" className="underline">
          Sign in
        </Link>{" "}
        to see your lineage.
      </p>
    );
  }
  if (query.data.status === "unnamed") {
    return (
      <p className="text-stone-300">
        You have not named your lineage yet.{" "}
        <Link href="/lineage/new" className="underline">
          Name it
        </Link>{" "}
        to join the world.
      </p>
    );
  }

  const { card, private: own, records } = query.data.profile;
  return (
    <div className="space-y-5">
      <div>
        <p className="mb-2 text-xs text-stone-500">This is what everyone else can see.</p>
        <PublicLineageCard lineage={card} />
      </div>

      <section aria-labelledby="titles-heading" className="rounded-lg border border-stone-800 p-4">
        <h3 id="titles-heading" className="text-sm text-stone-400">
          Titles
        </h3>
        {card.titles.length === 0 ? (
          <p className="mt-2 text-sm text-stone-500">
            None yet. Titles come from your lineage&rsquo;s record: long lives, die-offs survived,
            goals, discoveries.
          </p>
        ) : (
          <ul className="mt-2 space-y-1 text-sm">
            {card.titles.map((title) => (
              <li key={title.title} className="flex items-baseline justify-between gap-3">
                <span className="font-medium text-amber-200">{title.title}</span>
                <span className="text-stone-500">earned in year {title.earned_year}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="private-heading" className="rounded-lg border border-stone-800 p-4">
        <h3 id="private-heading" className="text-sm text-stone-400">
          Only you can see this
        </h3>
        <p className="mt-2 text-sm">
          Gold:{" "}
          <span className="font-semibold tabular-nums">
            {own.gold === null ? "none (not living)" : own.gold}
          </span>
        </p>
        <p className="mt-1 text-xs text-stone-500">
          Gold and skills belong to one life and are gone when it ends. The record above is your
          lineage&rsquo;s for good, across lives and worlds. It gives no advantage in play.
        </p>
        <ReminderToggle />
      </section>

      <DeleteAccount />

      {records.longest_life_ever && (
        <p className="text-sm text-stone-400">
          Longest life ever recorded:{" "}
          <span className="text-stone-200">
            {records.longest_life_ever.years}{" "}
            {records.longest_life_ever.years === 1 ? "year" : "years"}
          </span>
          , by the {records.longest_life_ever.name} lineage.
        </p>
      )}
    </div>
  );
}
