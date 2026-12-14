"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { percent } from "../../lib/skills";
import { eraName } from "../../lib/turn";
import { type EraProgress, type EraRisk, plural } from "../../lib/world";
import { useYearResolved } from "./use-world";

/**
 * How far the civilization is toward its next era, whether a transition is
 * under way, and how far above its upkeep floor it stands.
 *
 * Public: totals and shares only. A transition's risk is a word. Nothing here
 * says when its die-off will come, because the game never decides that ahead.
 */

const RISK_STYLE: Record<EraRisk, string> = {
  low: "border-stone-700 text-stone-300",
  elevated: "border-amber-800 bg-amber-950/30 text-amber-200",
  high: "border-red-800 bg-red-950/30 text-red-200",
  severe: "border-red-600 bg-red-950/50 text-red-100",
};

const signed = (value: number) =>
  `${value >= 0 ? "+" : "−"}${Math.abs(value).toLocaleString("en")}`;

function Condition({
  id,
  label,
  detail,
  met,
  fill,
}: {
  id: string;
  label: string;
  detail: string;
  met: boolean;
  /** 0 to 1: how far toward what is needed. */
  fill: number;
}) {
  const width = Math.min(Math.max(fill, 0), 1) * 100;
  return (
    <li data-condition={id} data-met={met ? "yes" : "no"}>
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="text-stone-200">{label}</span>
        <span className={met ? "text-emerald-300" : "text-stone-400"}>
          {met ? "Met" : "Not met"}
        </span>
      </div>
      <svg
        viewBox="0 0 100 6"
        preserveAspectRatio="none"
        className="mt-1 h-2.5 w-full rounded bg-stone-800"
        aria-hidden="true"
      >
        <rect width={width} height="6" className={met ? "fill-emerald-600" : "fill-stone-400"} />
      </svg>
      <p className="mt-1 text-xs text-stone-400">{detail}</p>
    </li>
  );
}

export function EraPanelView({ era }: { era: EraProgress }) {
  const { next, transition, prospect, upkeep } = era;
  const here = eraName(era.era.number);
  return (
    <section aria-labelledby="era-heading" className="space-y-3">
      <h3 id="era-heading" className="text-sm text-stone-400">
        Era progress
      </h3>
      <p className="text-sm text-stone-200" data-era-summary>
        {era.summary}
      </p>

      {next ? (
        <div className="rounded-lg border border-stone-800 p-4">
          <p className="text-sm text-stone-300">
            Toward the {eraName(next.number)}
            {next.held_before && " (held before, so it can be regained sooner)"}. All three must
            hold in the same year.
          </p>
          <ul className="mt-3 space-y-3">
            <Condition
              id="knowledge"
              label="Knowledge"
              met={next.knowledge.met}
              fill={next.knowledge.percent / 100}
              detail={`${next.knowledge.have.toLocaleString("en")} of ${next.knowledge.need.toLocaleString("en")} (${next.knowledge.percent}%). Knowledge comes from exploring.`}
            />
            <Condition
              id="gateway"
              label={`${next.gateway.skill} adoption`}
              met={next.gateway.met}
              fill={next.gateway.required > 0 ? next.gateway.share / next.gateway.required : 1}
              detail={`${percent(next.gateway.share)} of the living hold it. ${percent(next.gateway.required)} are needed.`}
            />
            <Condition
              id="years"
              label={`Years in the ${here}`}
              met={next.years.met}
              fill={next.years.minimum > 0 ? next.years.in_era / next.years.minimum : 1}
              detail={`${next.years.in_era} of at least ${plural(next.years.minimum, "year")}.`}
            />
          </ul>
        </div>
      ) : (
        <p className="rounded-lg border border-stone-800 p-4 text-sm text-stone-300">
          The {here} is the last era. There is nothing further to reach.
        </p>
      )}

      {transition.state === "in_progress" ? (
        <div
          role="status"
          data-transition="in_progress"
          data-risk={transition.risk}
          className={`rounded-lg border p-3 text-sm ${RISK_STYLE[transition.risk]}`}
        >
          <span className="font-semibold">Transition under way · risk {transition.risk}</span>
          <p className="mt-1">At risk: {transition.at_risk}.</p>
          <p className="mt-1 text-xs opacity-80">
            Entering a new era raises what everyone produces and how many are born, and it ends in a
            die-off. How large depends on how lopsided the change was. It may come in any year until
            it does. There is never a date.
          </p>
        </div>
      ) : (
        <p className="text-sm text-stone-400" data-transition="none">
          No transition is under way.
          {prospect && next && (
            <>
              {" "}
              Entering the {eraName(next.number)} would put this at risk: {prospect.at_risk}. As
              things stand, that risk looks{" "}
              <span data-prospect={prospect.risk}>{prospect.risk}</span>.
            </>
          )}
        </p>
      )}

      {upkeep ? (
        <div
          data-upkeep={upkeep.status}
          className={`rounded-lg border p-3 text-sm ${
            upkeep.status === "below"
              ? "border-red-800 bg-red-950/30 text-red-200"
              : "border-stone-800 text-stone-300"
          }`}
        >
          <span className="font-semibold">
            {upkeep.status === "below"
              ? `Below the floor for ${upkeep.years_below} of ${upkeep.years_to_fall} years`
              : `Holding the ${here}`}
          </span>
          <p className="mt-1" data-upkeep-margins>
            {signed(upkeep.population.margin)}{" "}
            {Math.abs(upkeep.population.margin) === 1 ? "person" : "people"},{" "}
            {signed(upkeep.core_skills.margin)}{" "}
            {Math.abs(upkeep.core_skills.margin) === 1 ? "point" : "points"}
          </p>
          <p className="mt-1 text-xs opacity-80">
            Against the floor: {upkeep.population.have.toLocaleString("en")} living of{" "}
            {upkeep.population.need.toLocaleString("en")} needed, and{" "}
            {percent(upkeep.core_skills.share)} holding this era's skills of{" "}
            {percent(upkeep.core_skills.required)} needed. Below either for {upkeep.years_to_fall}{" "}
            years in a row and the civilization falls back to the {upkeep.falls_to}. Nobody loses a
            skill, but skills from the lost era do nothing until it is regained.
          </p>
        </div>
      ) : (
        <p className="text-sm text-stone-400" data-upkeep="none">
          The Stone Age has no floor to hold: there is nowhere lower to fall.
        </p>
      )}

      {era.collapse && (
        <div
          data-collapse={era.collapse.margin < 0 ? "below" : "above"}
          className="rounded-lg border border-stone-800 p-3 text-sm text-stone-300"
        >
          <span className="font-semibold">
            Collapse line: {era.collapse.line.toLocaleString("en")} people
          </span>
          <p className="mt-1" data-collapse-margin>
            {era.collapse.living.toLocaleString("en")} are alive, {signed(era.collapse.margin)}{" "}
            against the line.
          </p>
          <p className="mt-1 text-xs opacity-80">
            If fewer than this are alive when a year ends, the civilization is over: nobody survives
            and everyone begins again in the Stone Age of a new world. The line is a share of the
            most alive in recent years ({era.collapse.recent_peak.toLocaleString("en")}
            ), and that share is higher in every era. The further a civilization has come, the less
            it can afford to lose.
          </p>
        </div>
      )}

      {era.regressions > 0 && (
        <p className="text-xs text-stone-500" data-regressions={era.regressions}>
          This world has fallen back {plural(era.regressions, "time")}. The furthest it has reached
          is the {eraName(era.highest_era)}.
        </p>
      )}
    </section>
  );
}

/** Loads the era section, and again whenever a year resolves. Shows nothing until it has loaded. */
export function EraPanel() {
  const query = useQuery({
    queryKey: ["era"],
    queryFn: async () => {
      const response = await fetch("/api/world/era", { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load.");
      return (await response.json()) as EraProgress;
    },
  });
  const client = useQueryClient();
  useYearResolved(
    useCallback(() => void client.invalidateQueries({ queryKey: ["era"] }), [client]),
  );
  if (!query.data) return null;
  return <EraPanelView era={query.data} />;
}
