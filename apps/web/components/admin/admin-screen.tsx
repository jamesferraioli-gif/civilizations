"use client";

import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

/** What GET /api/me/admin/stats returns. See loadAdminStats in packages/db. */
export interface AdminStats {
  generatedAt: string;
  world: {
    number: number;
    year: number;
    era: number;
    stability: number;
    knowledge: number;
    living: number;
    lastResolvedAt: string | null;
    lastYear: { year: number; births: number; deaths: number } | null;
  } | null;
  humans: {
    accounts: number;
    named: number;
    living: number;
    waiting: number;
    unnamed: number;
    newLastDay: number;
    newLastWeek: number;
    deleted: number;
    emailsOff: number;
  };
  bots: { active: number; living: number; waiting: number; retired: number };
  turns: {
    thisYear: { year: number; eligible: number; submitted: number } | null;
    recent: { year: number; eligible: number; submitted: number; skipped: number }[];
    idle: { one: number; three: number; seven: number };
  };
  emails: { year: number; sent: number; failed: number; pending: number } | null;
  flaggedNames: string[];
  /** Left out by an API from before reports existed. */
  reports?: { open: number; lineages: { name: string; reports: number; reasons: string[] }[] };
}

type Loaded = { status: "ok"; stats: AdminStats } | { status: "denied" };

const REFRESH_MS = 60_000;
/** A year should resolve once a day. Past this, something is wrong. */
const LATE_AFTER_HOURS = 25;

const count = (value: number) => value.toLocaleString("en-US");
/** A share as a whole percentage, or a dash when there is nobody to take a share of. */
export const share = (part: number, whole: number) =>
  whole > 0 ? `${Math.round((part / whole) * 100)}%` : "–";

/** How long ago, in words: "5 minutes ago", "3 hours ago". */
export function ago(then: string, now: number): string {
  const minutes = Math.max(0, Math.round((now - new Date(then).getTime()) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  return `${Math.round(hours / 24)} days ago`;
}

function Tile({
  label,
  value,
  note,
  tone = "plain",
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  tone?: "plain" | "warn";
}) {
  return (
    <div
      className={`rounded-lg border p-3 ${
        tone === "warn" ? "border-amber-700 bg-amber-950/30" : "border-stone-800"
      }`}
    >
      <dt className="text-xs text-stone-400">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums text-stone-100">{value}</dd>
      {note && <p className="mt-1 text-xs text-stone-500">{note}</p>}
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = `admin-${title.toLowerCase().replace(/\W+/g, "-")}`;
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h3 id={id} className="text-sm font-medium text-stone-300">
        {title}
      </h3>
      {children}
    </section>
  );
}

const Tiles = ({ children }: { children: ReactNode }) => (
  <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">{children}</dl>
);

/**
 * The owner's view of the game: how many people and computer-run lineages
 * there are, who is taking their turn, and whether the daily machinery ran.
 * Only an admin's account can load it; for anyone else there is nothing here.
 */
export function AdminScreen({ now = () => Date.now() }: { now?: () => number }) {
  const query = useQuery<Loaded>({
    queryKey: ["admin-stats"],
    queryFn: async () => {
      const response = await fetch("/api/me/admin/stats", { cache: "no-store" });
      if (response.status === 401 || response.status === 404) return { status: "denied" };
      if (!response.ok) throw new Error("Could not load the numbers.");
      return { status: "ok", stats: (await response.json()) as AdminStats };
    },
    refetchInterval: REFRESH_MS,
    staleTime: 0,
    retry: false,
  });

  if (query.isPending) return <p className="text-stone-400">Loading…</p>;
  if (query.isError) {
    return (
      <div role="alert" className="space-y-3">
        <p>Could not load the numbers.</p>
        <button
          type="button"
          onClick={() => query.refetch()}
          className="rounded-md border border-stone-600 px-3 py-2 text-sm"
        >
          Try again
        </button>
      </div>
    );
  }
  if (query.data.status === "denied") return <p className="text-stone-400">Nothing here.</p>;

  const { stats } = query.data;
  const { world, humans, bots, turns, emails } = stats;
  const last = turns.recent[0] ?? null;
  const lateHours = world?.lastResolvedAt
    ? (now() - new Date(world.lastResolvedAt).getTime()) / 3_600_000
    : null;
  const late = lateHours !== null && lateHours > LATE_AFTER_HOURS;

  return (
    <div className="space-y-6">
      <p className="flex items-center justify-between gap-3 text-xs text-stone-500">
        <span>
          Only you can see this. Updated {ago(stats.generatedAt, now())}; refreshes every minute.
        </span>
        <button
          type="button"
          onClick={() => query.refetch()}
          disabled={query.isFetching}
          className="rounded-md border border-stone-700 px-2 py-1 text-stone-300 disabled:opacity-50"
        >
          {query.isFetching ? "Refreshing…" : "Refresh"}
        </button>
      </p>

      <Group title="People">
        <Tiles>
          <Tile
            label="Players"
            value={count(humans.named)}
            note="People who have named a lineage"
          />
          <Tile label="Alive now" value={count(humans.living)} />
          <Tile label="Waiting to be born" value={count(humans.waiting)} />
          <Tile label="New in the last day" value={count(humans.newLastDay)} />
          <Tile label="New in the last week" value={count(humans.newLastWeek)} />
          <Tile
            label="Signed in, never named"
            value={count(humans.unnamed)}
            note="Started and went no further"
          />
          <Tile label="Deleted accounts" value={count(humans.deleted)} />
          <Tile
            label="Daily email off"
            value={count(humans.emailsOff)}
            note={`${share(humans.emailsOff, humans.accounts)} of accounts`}
          />
        </Tiles>
      </Group>

      <Group title="Computer-run lineages">
        <Tiles>
          <Tile label="In the game" value={count(bots.active)} />
          <Tile label="Alive now" value={count(bots.living)} />
          <Tile label="Waiting to be born" value={count(bots.waiting)} />
          <Tile label="Retired" value={count(bots.retired)} note="Made room for a person" />
          <Tile
            label="People among the living"
            value={share(humans.living, humans.living + bots.living)}
            note={`${count(humans.living)} of ${count(humans.living + bots.living)}`}
          />
        </Tiles>
      </Group>

      <Group title="Turns (people only)">
        <Tiles>
          {turns.thisYear && (
            <Tile
              label={`Chosen so far, year ${turns.thisYear.year}`}
              value={`${count(turns.thisYear.submitted)} of ${count(turns.thisYear.eligible)}`}
              note={share(turns.thisYear.submitted, turns.thisYear.eligible)}
            />
          )}
          {last && (
            <Tile
              label={`Skipped last year (${last.year})`}
              value={`${count(last.skipped)} of ${count(last.eligible)}`}
              note={`${share(last.skipped, last.eligible)} played their default`}
              tone={last.eligible > 0 && last.skipped * 2 > last.eligible ? "warn" : "plain"}
            />
          )}
          <Tile label="Missed 1 or more in a row" value={count(turns.idle.one)} />
          <Tile label="Missed 3 or more in a row" value={count(turns.idle.three)} />
          <Tile
            label="Missed 7 or more in a row"
            value={count(turns.idle.seven)}
            note="Alive, but gone for a week"
          />
        </Tiles>
        {turns.recent.length > 0 && (
          <table className="w-full text-left text-sm tabular-nums">
            <caption className="sr-only">Turns taken and skipped in recent years</caption>
            <thead className="text-xs text-stone-400">
              <tr>
                <th scope="col" className="py-1 font-normal">
                  Year
                </th>
                <th scope="col" className="py-1 text-right font-normal">
                  Alive
                </th>
                <th scope="col" className="py-1 text-right font-normal">
                  Chose
                </th>
                <th scope="col" className="py-1 text-right font-normal">
                  Skipped
                </th>
                <th scope="col" className="py-1 text-right font-normal">
                  Skipped %
                </th>
              </tr>
            </thead>
            <tbody>
              {turns.recent.map((row) => (
                <tr key={row.year} className="border-t border-stone-800">
                  <th scope="row" className="py-1 font-normal">
                    {row.year}
                  </th>
                  <td className="py-1 text-right">{count(row.eligible)}</td>
                  <td className="py-1 text-right">{count(row.submitted)}</td>
                  <td className="py-1 text-right">{count(row.skipped)}</td>
                  <td className="py-1 text-right">{share(row.skipped, row.eligible)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Group>

      <Group title="The world and the daily run">
        {world ? (
          <Tiles>
            <Tile
              label={`World ${world.number}`}
              value={`Year ${count(world.year)}`}
              note={`Era ${world.era}`}
            />
            <Tile label="Living, everyone" value={count(world.living)} />
            <Tile
              label="Stability"
              value={world.stability}
              tone={world.stability < 30 ? "warn" : "plain"}
            />
            <Tile label="Knowledge" value={count(world.knowledge)} />
            {world.lastYear && (
              <Tile
                label={`Year ${world.lastYear.year}`}
                value={`+${count(world.lastYear.births)} / −${count(world.lastYear.deaths)}`}
                note="Births and deaths"
              />
            )}
            <Tile
              label="Last year resolved"
              value={world.lastResolvedAt ? ago(world.lastResolvedAt, now()) : "Never"}
              note={late ? "More than a day ago: check the worker" : "On schedule"}
              tone={late ? "warn" : "plain"}
            />
          </Tiles>
        ) : (
          <p className="text-sm text-stone-400">There is no active world.</p>
        )}
      </Group>

      {emails && (
        <Group title={`Daily email, year ${emails.year}`}>
          <Tiles>
            <Tile label="Sent" value={count(emails.sent)} />
            <Tile
              label="Failed"
              value={count(emails.failed)}
              tone={emails.failed > 0 ? "warn" : "plain"}
            />
            <Tile
              label="Not sent yet"
              value={count(emails.pending)}
              tone={emails.pending > 0 ? "warn" : "plain"}
            />
          </Tiles>
        </Group>
      )}

      <Group title="Names to look at">
        {stats.flaggedNames.length === 0 ? (
          <p className="text-sm text-stone-400">
            No player&rsquo;s lineage name fails the family-safe filter.
          </p>
        ) : (
          <>
            <p className="text-sm text-amber-200">
              These players&rsquo; names would be refused today. They were chosen before the filter.
            </p>
            <ul className="flex flex-wrap gap-2 text-sm">
              {stats.flaggedNames.map((name) => (
                <li key={name} className="rounded border border-amber-800 px-2 py-1">
                  {name}
                </li>
              ))}
            </ul>
          </>
        )}
      </Group>

      <Group title="Reports from players">
        {!stats.reports || stats.reports.open === 0 ? (
          <p className="text-sm text-stone-400">No open reports.</p>
        ) : (
          <>
            <p className="text-sm text-amber-200">
              {count(stats.reports.open)} open {stats.reports.open === 1 ? "report" : "reports"}.
            </p>
            <ul aria-label="Reported lineages" className="space-y-2 text-sm">
              {stats.reports.lineages.map((row) => (
                <li key={row.name} className="rounded border border-amber-800 px-2 py-1">
                  <span className="font-medium">{row.name}</span>{" "}
                  <span className="text-stone-400">
                    · {row.reports} {row.reports === 1 ? "report" : "reports"}
                  </span>
                  {row.reasons.map((reason, index) => (
                    <p key={index} className="text-stone-300">
                      &ldquo;{reason}&rdquo;
                    </p>
                  ))}
                </li>
              ))}
            </ul>
          </>
        )}
      </Group>
    </div>
  );
}
