"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { eraName } from "../../lib/turn";
import { type QueueStanding, causeLabel, plural } from "../../lib/world";
import { QueryProvider } from "../query-provider";
import { DeadlineCountdown, useServerNow } from "../turn/deadline-countdown";
import { Predictions } from "./predictions";
import { type Loaded, useWorldQuery } from "./use-world";

const go = (path: string) => window.location.assign(path);

/** Where a player waits when their character is dead or not yet born. */
export function QueueScreen({ navigate = go }: { navigate?: (path: string) => void }) {
  return (
    <QueryProvider>
      <QueueLoader navigate={navigate} />
    </QueryProvider>
  );
}

function QueueLoader({ navigate }: { navigate: (path: string) => void }) {
  const query = useWorldQuery<QueueStanding>("queue", "/api/me/queue");
  const error = query.error;

  // Born, signed out or unnamed: this is no longer the right page.
  useEffect(() => {
    if (!error) return;
    if (error.status === 401) navigate("/sign-in?error=session");
    else if (error.state === "living") navigate("/home");
    else if (error.state === "no_lineage") navigate("/lineage/new");
  }, [error, navigate]);

  if (query.data) return <QueueView loaded={query.data} navigate={navigate} />;

  if (error && error.state === "not_queued") {
    return (
      <div role="status" className="mx-auto max-w-md space-y-2 py-16 text-center">
        <p className="font-medium">You are not in a queue right now.</p>
        <p className="text-sm text-stone-400">
          There is no world to wait for at the moment. A new one will begin soon.
        </p>
      </div>
    );
  }
  if (error && error.status !== 401 && error.status !== 404) {
    return (
      <div role="alert" className="mx-auto max-w-md space-y-3 py-16 text-center">
        <p className="font-medium">Your place in line could not be loaded.</p>
        <p className="text-sm text-stone-400">{error.message}</p>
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
  return (
    <p role="status" className="py-16 text-center text-stone-400">
      {error ? "One moment…" : "Finding your place in line…"}
    </p>
  );
}

/** "when this year resolves", "next year", "in about 4 years". */
function waitText(years: number | null): string {
  if (years === null) return "The world is full. Nobody can be born until there is room.";
  if (years <= 0) return "When this year resolves, if nothing changes.";
  if (years === 1) return "Next year: about 1 real day after this year resolves.";
  return `In about ${years} years: roughly ${years} real days after this year resolves.`;
}

/** The last life, if there was one: how long it lasted and how it ended. */
function LastLife({ data }: { data: QueueStanding }) {
  return (
    <section aria-labelledby="last-life-heading" className="rounded-lg border border-stone-800 p-4">
      <h2 id="last-life-heading" className="text-sm text-stone-400">
        Your last life
      </h2>
      {data.last_life ? (
        <>
          <p className="mt-1 text-lg font-semibold">
            Lived {plural(data.last_life.years_lived, "year")}
          </p>
          <p className="mt-1 text-sm text-stone-400">
            Born in year {data.last_life.born_year}, died in year {data.last_life.died_year}. Cause:{" "}
            {causeLabel(data.last_life.cause_of_death)}. Gold does not carry over.
          </p>
        </>
      ) : (
        <p className="mt-1 text-sm text-stone-400">This will be your first life in this world.</p>
      )}
    </section>
  );
}

/**
 * While the world is small nobody waits. The player still sees how their last
 * life ended, then starts the next one when they are ready.
 */
function BornNow({ data, navigate }: { data: QueueStanding; navigate: (path: string) => void }) {
  const [state, setState] = useState<"idle" | "starting" | { error: string }>("idle");

  const start = async () => {
    setState("starting");
    try {
      const response = await fetch("/api/me/born", { method: "POST" });
      if (response.ok) {
        navigate("/home");
        return;
      }
      const body = (await response.json().catch(() => null)) as { message?: string } | null;
      setState({ error: body?.message ?? "That did not work. Try again in a moment." });
    } catch {
      setState({ error: "That did not work. Try again in a moment." });
    }
  };

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">
          {data.last_life ? (
            <>
              The <span className="text-amber-200">{data.lineage.name}</span> lineage lives on
            </>
          ) : (
            <>
              Welcome, <span className="text-amber-200">{data.lineage.name}</span> lineage
            </>
          )}
        </h1>
        <p className="text-stone-400">
          The world is still small, so nobody waits. Your new life can begin right now, in year{" "}
          {data.world.year}.
        </p>
      </header>

      <LastLife data={data} />

      <div className="space-y-2">
        <button
          type="button"
          onClick={() => void start()}
          disabled={state === "starting"}
          className="w-full rounded-md bg-amber-200 px-4 py-3 text-lg font-semibold text-stone-900 disabled:opacity-60 sm:w-auto"
        >
          {state === "starting" ? "Starting…" : "Start your new life now"}
        </button>
        {typeof state === "object" && (
          <p role="alert" className="text-sm text-red-300">
            {state.error}
          </p>
        )}
      </div>
    </div>
  );
}

export function QueueView({
  loaded,
  navigate = go,
}: {
  loaded: Loaded<QueueStanding>;
  navigate?: (path: string) => void;
}) {
  const { data, clockOffsetMs } = loaded;
  const serverNow = useServerNow(clockOffsetMs);
  const { queue } = data;

  if (data.can_be_born_now) return <BornNow data={data} navigate={navigate} />;

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">
          The <span className="text-amber-200">{data.lineage.name}</span> lineage is waiting to be
          born
        </h1>
        <p className="text-stone-400">
          Everyone waits in one line, new players and the dead alike. Births happen when a year
          resolves, first in line first. Right guesses about what is coming move you up.
        </p>
      </header>

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-stone-800 p-4">
          <dt className="text-sm text-stone-400">Your place in line</dt>
          <dd className="mt-1 text-3xl font-semibold tabular-nums">
            {queue.position.toLocaleString("en")}
            <span className="text-base font-normal text-stone-400">
              {" "}
              of {queue.length.toLocaleString("en")}
            </span>
          </dd>
        </div>
        <div className="rounded-lg border border-stone-800 p-4">
          <dt className="text-sm text-stone-400">Projected birth year</dt>
          <dd className="mt-1 text-3xl font-semibold tabular-nums">
            {queue.projected_birth_year === null ? "Unknown" : `Year ${queue.projected_birth_year}`}
          </dd>
        </div>
        <div className="rounded-lg border border-stone-800 p-4">
          <dt className="text-sm text-stone-400">Current year</dt>
          <dd className="mt-1 text-3xl font-semibold tabular-nums">Year {data.world.year}</dd>
          <p className="mt-1 text-xs text-stone-500">{eraName(data.world.era)}</p>
        </div>
      </dl>

      <div className="rounded-lg border border-stone-800 p-4">
        <p className="font-medium">{waitText(queue.years_to_wait)}</p>
        <p className="mt-1 text-sm text-stone-400">
          This is an estimate, worked out again every year. It assumes nobody dies and nobody else
          joins. {plural(data.population.living, "person is", "people are")} alive now; more people
          alive means more births each year.
        </p>
      </div>

      {data.predictions && <Predictions predictions={data.predictions} year={data.world.year} />}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <DeadlineCountdown
          deadlineAt={data.deadline_at}
          serverNow={serverNow}
          resolving={data.resolving}
          label="Next births in"
        />
        <LastLife data={data} />
      </div>

      <p className="text-sm text-stone-400">
        While you wait you can{" "}
        <Link href="/world" className="underline">
          watch the world
        </Link>
        . This page moves you to your turn by itself when you are born.
      </p>
    </div>
  );
}
