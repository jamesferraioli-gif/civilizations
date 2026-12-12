"use client";

import { eraName } from "../../lib/turn";
import {
  type Dashboard,
  cataclysmText,
  causeLabel,
  deathsByCauseText,
  foodText,
  plural,
} from "../../lib/world";
import { QueryProvider } from "../query-provider";
import { DeadlineCountdown, useServerNow } from "../turn/deadline-countdown";
import { type Loaded, useWorldQuery } from "./use-world";

/** The public state of the world. Totals only: nothing here is about any one player. */
export function DashboardScreen() {
  return (
    <QueryProvider>
      <DashboardLoader />
    </QueryProvider>
  );
}

/** The dashboard for a page that already has a query cache, such as the world view. */
export function DashboardLoader() {
  const query = useWorldQuery<Dashboard>("dashboard", "/api/world/dashboard");

  if (query.data) return <DashboardView loaded={query.data} />;
  if (query.isError) {
    return (
      <div role="alert" className="mx-auto max-w-md space-y-3 py-16 text-center">
        <p className="font-medium">
          {query.error.status === 503
            ? "There is no world right now."
            : "The world could not be loaded."}
        </p>
        <p className="text-sm text-stone-400">
          {query.error.status === 503 ? "A new one will begin soon." : query.error.message}
        </p>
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
      Loading the world…
    </p>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-lg border border-stone-800 p-3">
      <dt className="text-sm text-stone-400">{label}</dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums">{value}</dd>
      {note && <p className="mt-1 text-xs text-stone-500">{note}</p>}
    </div>
  );
}

export function DashboardView({ loaded }: { loaded: Loaded<Dashboard> }) {
  const { data, clockOffsetMs } = loaded;
  const serverNow = useServerNow(clockOffsetMs);
  const last = data.last_year;
  const recent = [...data.history].reverse().slice(0, 10);

  return (
    <div className="@container space-y-5">
      <header>
        <h2 className="text-2xl font-semibold tracking-tight">
          Year {data.world.year} of the {eraName(data.world.era)}
        </h2>
        <p className="mt-1 text-stone-400">World {data.world.number}</p>
      </header>

      <dl className="grid grid-cols-2 gap-3 @2xl:grid-cols-4">
        <Stat label="Year" value={String(data.world.year)} />
        <Stat label="Era" value={eraName(data.world.era)} note={`Era ${data.world.era}`} />
        <Stat
          label="Living"
          value={data.population.living.toLocaleString("en")}
          note={`The land can hold ${data.population.cap.toLocaleString("en")}`}
        />
        <Stat
          label="Waiting to be born"
          value={data.queue.length.toLocaleString("en")}
          note="In one line, first in first out"
        />
        <Stat
          label="Food in store"
          value={foodText(data.food.reserve)}
          note={
            last?.food
              ? last.food.shortfall > 0
                ? `Last year fell ${foodText(last.food.shortfall)} short`
                : `Last year: ${foodText(last.food.produced)} gathered, ${foodText(last.food.consumed)} eaten`
              : "What is left after everyone has eaten"
          }
        />
        <Stat
          label="Knowledge"
          value={data.knowledge.toLocaleString("en")}
          note="From discoveries"
        />
        <Stat
          label="Stability"
          value={`${Math.round(data.stability.value)}`}
          note={`Out of ${data.stability.max}. Falls with hunger, missed turns and hoarding. Below 50, fewer births`}
        />
      </dl>

      {data.risks.food_reserve_low && data.population.living > 0 && (
        <p role="alert" className="rounded-lg border border-amber-800 bg-amber-950/30 p-4 text-sm">
          <strong className="text-amber-200">Food is running low.</strong>{" "}
          <span className="text-stone-300">
            There is less in store than everyone eats in a year. If a year falls short, people
            starve and no children are born.
          </span>
        </p>
      )}

      <Warnings warnings={data.warnings ?? []} />

      {data.previous_world && (
        <p className="rounded-lg border border-stone-800 p-4 text-sm text-stone-300">
          World {data.previous_world.number} ended after{" "}
          {plural(data.previous_world.years_lasted, "year")}. What finished it:{" "}
          {causeLabel(data.previous_world.cause).toLowerCase()}. Everyone began again here, in the
          Stone Age.
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-3">
        <DeadlineCountdown
          deadlineAt={data.deadline_at}
          serverNow={serverNow}
          resolving={data.resolving}
          label="Until this year ends"
          resolvingHref={`/resolving?next=${encodeURIComponent("/world?panel=dashboard")}`}
        />
        <section
          aria-labelledby="last-year-heading"
          className="rounded-lg border border-stone-800 p-4 @2xl:col-span-2"
        >
          <h3 id="last-year-heading" className="text-sm text-stone-400">
            Last year
          </h3>
          {last ? (
            <>
              <p className="mt-1 text-lg font-semibold">
                Year {last.year}: {plural(last.births, "birth")}, {plural(last.deaths, "death")}
              </p>
              {last.cataclysm && (
                <p className="mt-1 text-sm font-medium text-amber-200">
                  {cataclysmText(last.cataclysm)}
                </p>
              )}
              <p className="mt-1 text-sm text-stone-400">
                {last.deaths > 0
                  ? `Deaths: ${deathsByCauseText(last.deaths_by_cause)}. `
                  : "Nobody died. "}
                {plural(last.population_end, "person", "people")} alive at the end of the year.
              </p>
            </>
          ) : (
            <p className="mt-1 text-sm text-stone-400">
              No year has been resolved yet. The first will be at the deadline.
            </p>
          )}
        </section>
      </div>

      <section aria-labelledby="regions-heading">
        <h3 id="regions-heading" className="mb-2 text-lg font-semibold">
          Regions
        </h3>
        {data.regions.length === 0 ? (
          <p className="text-sm text-stone-400">No region has been discovered.</p>
        ) : (
          <ul className="grid grid-cols-1 gap-3 @md:grid-cols-2">
            {data.regions.map((region) => (
              <li key={region.id} className="rounded-lg border border-stone-800 p-4">
                <p className="font-medium">{region.name}</p>
                <p className="mt-1 text-sm text-stone-400">
                  {plural(region.population, "person", "people")} living here
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {recent.length > 0 && (
        <section aria-labelledby="history-heading">
          <h3 id="history-heading" className="mb-2 text-lg font-semibold">
            Recent years
          </h3>
          <div className="overflow-x-auto rounded-lg border border-stone-800">
            <table className="w-full text-left text-sm">
              <thead className="text-stone-400">
                <tr>
                  {["Year", "Births", "Deaths", "Alive at year end"].map((heading) => (
                    <th key={heading} scope="col" className="px-4 py-2 font-normal">
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {recent.map((year) => (
                  <tr key={year.year} className="border-t border-stone-800">
                    <th scope="row" className="px-4 py-2 font-normal">
                      {year.year}
                    </th>
                    <td className="px-4 py-2">{year.births}</td>
                    <td className="px-4 py-2">{year.deaths}</td>
                    <td className="px-4 py-2">{year.population_end}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <p className="text-xs text-stone-500">
        Only totals are shown. What each person chooses is never revealed.
      </p>
    </div>
  );
}

const LEVEL_STYLE = {
  high: "border-red-800 bg-red-950/30 text-red-200",
  elevated: "border-amber-800 bg-amber-950/30 text-amber-200",
  low: "border-stone-700 text-stone-300",
} as const;

/**
 * What could bring on a die-off, and how close it is. Levels and causes only:
 * the game never says when, because nothing happens on a date.
 */
function Warnings({ warnings }: { warnings: NonNullable<Dashboard["warnings"]> }) {
  return (
    <section aria-labelledby="warnings-heading" className="space-y-2">
      <h3 id="warnings-heading" className="text-sm text-stone-400">
        Warning signs
      </h3>
      {warnings.length === 0 ? (
        <p className="text-sm text-stone-400">
          None. The civilization is in balance: no die-off is brewing.
        </p>
      ) : (
        <ul className="space-y-2">
          {warnings.map((warning) => (
            <li
              key={warning.trigger}
              className={`rounded-lg border p-3 text-sm ${LEVEL_STYLE[warning.level]}`}
            >
              <span className="font-semibold capitalize">{warning.level}</span> · {warning.reason}
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-stone-500">
        While a warning lasts, every year carries a chance of a die-off, growing the further out of
        balance things are. There is never a date.
      </p>
    </section>
  );
}
