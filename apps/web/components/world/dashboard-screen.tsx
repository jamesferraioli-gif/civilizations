"use client";

import { ProjectProgress } from "../projects/projects-screen";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { type Adoption, percent } from "../../lib/skills";
import { eraName } from "../../lib/turn";
import {
  type Dashboard,
  type RiskLevel,
  type RiskReading,
  cataclysmText,
  causeLabel,
  deathsByCauseText,
  foodText,
  plural,
} from "../../lib/world";
import { QueryProvider } from "../query-provider";
import { DeadlineCountdown, useServerNow } from "../turn/deadline-countdown";
import { EraPanel } from "./era-panel";
import { PoliticsPanel } from "./politics-panel";
import { type Loaded, useWorldQuery, useYearResolved } from "./use-world";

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

      <EraPanel />

      <Windfalls windfalls={data.windfalls ?? []} />
      {data.meteor_warning && (
        <p
          role="status"
          className="rounded-md border border-red-700 bg-red-950/40 p-3 text-sm text-red-100"
        >
          <span className="font-semibold">Planetary defence: a meteor is coming.</span> It lands in{" "}
          {data.meteor_warning.in_years} {data.meteor_warning.in_years === 1 ? "year" : "years"}.
        </p>
      )}
      <ProjectProgress />

      <RiskIndicators
        levels={data.risk_levels ?? legacyLevels(data.warnings ?? [])}
        scale={data.risk_scale}
      />

      <SinceCataclysm years={data.years_since_cataclysm} />

      {data.politics && <PoliticsPanel politics={data.politics} year={data.world.year} />}

      <AdoptionChart />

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

const LEVEL_STYLE: Record<RiskLevel, string> = {
  severe: "border-red-600 bg-red-950/50 text-red-100",
  high: "border-red-800 bg-red-950/30 text-red-200",
  elevated: "border-amber-800 bg-amber-950/30 text-amber-200",
  low: "border-stone-700 text-stone-300",
};
/** A mark beside the word, so the level never rests on colour alone. */
const LEVEL_MARK: Record<RiskLevel, string> = { low: "○", elevated: "◔", high: "◑", severe: "●" };
const FALLBACK_LABEL: Record<RiskLevel, string> = {
  low: "Low",
  elevated: "Raised",
  high: "High",
  severe: "Severe",
};

/**
 * What could bring on a die-off, and how close each cause is: one level for
 * each of the five triggers, always all five. A level and a cause only: the
 * game never says when, because nothing happens on a date.
 */
export function RiskIndicators({
  levels,
  scale,
}: {
  levels: RiskReading[];
  scale?: Dashboard["risk_scale"];
}) {
  const quiet = levels.every((risk) => risk.level === "low");
  return (
    <section aria-labelledby="warnings-heading" className="space-y-2">
      <h3 id="warnings-heading" className="text-sm text-stone-400">
        Risk of a die-off
      </h3>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {levels.map((risk) => (
          <li
            key={risk.trigger}
            className={`rounded-lg border p-3 text-sm ${LEVEL_STYLE[risk.level]}`}
          >
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-stone-200">{risk.name}</span>
              <span className="whitespace-nowrap font-semibold">
                <span aria-hidden="true">{LEVEL_MARK[risk.level]} </span>
                {risk.label}
              </span>
            </div>
            {risk.reason && <p className="mt-1 text-xs opacity-90">{risk.reason}</p>}
          </li>
        ))}
      </ul>
      <p className="text-xs text-stone-500">
        {quiet
          ? "The civilization is in balance: no die-off is brewing. "
          : "While a risk is raised, every year carries a chance of a die-off, growing the further out of balance things are. "}
        There is never a date.
        {scale && scale.length > 0 && (
          <> Levels, in order: {scale.map((s) => s.label).join(", ")}.</>
        )}
      </p>
    </section>
  );
}

/** For a server from before the panel had all five triggers: only the ones that are up. */
function legacyLevels(warnings: NonNullable<Dashboard["warnings"]>): RiskReading[] {
  return warnings.map((warning) => ({
    trigger: warning.trigger,
    name: warning.trigger.replace(/_/g, " "),
    level: warning.level,
    label: FALLBACK_LABEL[warning.level],
    reason: warning.reason,
  }));
}

/**
 * How long since the last cataclysm, as a plain fact. There is no cataclysm
 * risk indicator, because nothing about one can be known or changed.
 */
export function SinceCataclysm({ years }: { years: number | null | undefined }) {
  if (years === undefined) return null;
  return (
    <p
      className="text-sm text-stone-400"
      title="This is information only. It does not predict anything: a cataclysm cannot be forecast or prevented."
    >
      {years === null
        ? "No cataclysm has struck this world."
        : `Years since last cataclysm: ${years}`}
      <span className="ml-2 text-xs text-stone-500">
        Information only. It does not predict anything.
      </span>
    </p>
  );
}

/** Good fortune still running: a bumper harvest, a golden age. */
function Windfalls({ windfalls }: { windfalls: NonNullable<Dashboard["windfalls"]> }) {
  if (windfalls.length === 0) return null;
  return (
    <ul aria-label="Windfalls" className="flex flex-wrap gap-2 text-sm">
      {windfalls.map((windfall) => (
        <li
          key={windfall.type}
          className="rounded-lg border border-emerald-800 bg-emerald-950/30 px-3 py-1.5 text-emerald-100"
        >
          {windfall.name}
          <span className="ml-2 text-xs text-emerald-300/80">
            {windfall.years_left} {windfall.years_left === 1 ? "year" : "years"} left
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Each skill's share of the living, drawn against its safe band. The bands are
 * public; what nobody can see is what everyone else is choosing this year. The
 * shares are from the last resolved year, never the one being played.
 */
export function AdoptionChart() {
  const query = useQuery({
    queryKey: ["adoption"],
    queryFn: async () => {
      const response = await fetch("/api/world/adoption", { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load.");
      return (await response.json()) as Adoption;
    },
  });
  const client = useQueryClient();
  useYearResolved(
    useCallback(() => void client.invalidateQueries({ queryKey: ["adoption"] }), [client]),
  );

  if (!query.data) return null;
  const skills = query.data.skills;
  const flagged = skills.filter((skill) => skill.status !== "inside");
  return (
    <section aria-labelledby="adoption-heading" className="space-y-2">
      <h3 id="adoption-heading" className="text-sm text-stone-400">
        Skills against their safe bands
      </h3>
      <ul className="space-y-2">
        {skills.map((skill) => {
          const out = skill.status !== "inside";
          return (
            <li key={skill.skill_id} data-skill={skill.skill_id} data-status={skill.status}>
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className={out ? "font-semibold text-amber-200" : "text-stone-300"}>
                  {out ? "⚠ " : ""}
                  {skill.name}
                </span>
                <span className="tabular-nums text-stone-400">
                  {percent(skill.share)}
                  <span className="text-stone-600">
                    {" "}
                    ·{" "}
                    {skill.judged
                      ? `safe ${percent(skill.band_min)} to ${percent(skill.band_max)}`
                      : "no safe range in this era"}
                  </span>
                </span>
              </div>
              <svg
                viewBox="0 0 100 6"
                preserveAspectRatio="none"
                className="mt-1 h-2.5 w-full rounded bg-stone-800"
                aria-hidden="true"
              >
                {/* The safe band, drawn behind the bar. None where no band applies. */}
                <rect
                  opacity={skill.judged ? 1 : 0}
                  x={skill.band_min * 100}
                  width={(skill.band_max - skill.band_min) * 100}
                  height="6"
                  className="fill-emerald-900"
                />
                <rect
                  width={Math.max(skill.share * 100, skill.share > 0 ? 0.8 : 0)}
                  y="1.5"
                  height="3"
                  className={out ? "fill-amber-300" : "fill-emerald-300"}
                />
              </svg>
            </li>
          );
        })}
      </ul>
      {/* The same in words, for a screen reader and for anyone who prefers text. */}
      <ul className={flagged.length > 0 ? "space-y-1 text-sm" : "sr-only"}>
        {(flagged.length > 0 ? flagged : skills).map((skill) => (
          <li key={skill.skill_id} className="text-amber-200">
            {skill.indicator}
          </li>
        ))}
      </ul>
      {flagged.length > 0 && (
        <ul className="sr-only">
          {skills
            .filter((skill) => skill.status === "inside")
            .map((skill) => (
              <li key={skill.skill_id}>{skill.indicator}</li>
            ))}
        </ul>
      )}
      <p className="text-xs text-stone-500">
        {query.data.year === null
          ? "No year has been resolved yet."
          : `As of year ${query.data.year}.`}{" "}
        A skill outside its band, too many or too few, adds to the risk of a die-off.
      </p>
    </section>
  );
}
