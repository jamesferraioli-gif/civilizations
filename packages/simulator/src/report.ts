import { ERA_TABLE } from "@civ/rules";
import type { BotMix } from "./bots";
import {
  type Check,
  type ControlMetrics,
  type Distribution,
  type Metrics,
  type Targets,
  check,
} from "./metrics";
import { type Setup, canonical, engineVersion, hashOf } from "./settings";

/**
 * The tuning report, as data (report.json) and as a page to read (report.md).
 *
 * The data holds nothing that changes between two runs of the same command: no
 * time, no machine, no thread count. The same seed, ruleset and bots always
 * write the same bytes.
 */

export interface Report {
  /** Enough to play the same worlds again. */
  run: {
    seed: number;
    worlds: number;
    years: number;
    rulesetHash: string;
    engineVersion: string;
    bots: BotMix;
    controlWorlds: number;
  };
  checks: Check[];
  metrics: Metrics;
  control: ControlMetrics | null;
  targets: Targets;
}

export function buildReport(input: {
  seed: number;
  setup: Setup;
  metrics: Metrics;
  control: ControlMetrics | null;
  targets: Targets;
}): Report {
  return {
    run: {
      seed: input.seed,
      worlds: input.metrics.worlds,
      years: input.setup.years,
      rulesetHash: hashOf(input.setup.ruleset),
      engineVersion: engineVersion(input.setup),
      bots: input.setup.mix,
      controlWorlds: input.control?.worlds ?? 0,
    },
    checks: check(input.metrics, input.control, input.targets),
    metrics: input.metrics,
    control: input.control,
    targets: input.targets,
  };
}

/** report.json: keys sorted, two-space indent, a newline at the end. */
export function reportJson(report: Report): string {
  return `${JSON.stringify(JSON.parse(canonical(report)), null, 2)}\n`;
}

const eraName = (era: number | string) =>
  ERA_TABLE.find((row) => row.number === Number(era))?.name ?? `Era ${era}`;
const percent = (value: number, places = 1) => `${(value * 100).toFixed(places)}%`;
const table = (head: string[], rows: (string | number)[][]) =>
  [
    `| ${head.join(" | ")} |`,
    `| ${head.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.join(" | ")} |`),
  ].join("\n");

/** A row of bars, one per bin, scaled to the fullest bin. */
function bars(counts: readonly number[], label: (bin: number) => string): string {
  const most = Math.max(...counts, 1);
  return counts
    .map((count, bin) => {
      const width = Math.round((count / most) * 40);
      return `    ${label(bin).padEnd(14)} ${"#".repeat(width)}${count > 0 && width === 0 ? "." : ""} ${count}`;
    })
    .join("\n");
}

const tollRow = (name: string, d: Distribution) => [
  name,
  d.count,
  percent(d.mean),
  percent(d.median),
  percent(d.p10),
  percent(d.p90),
  percent(d.max),
];

/** report.md: the same numbers, for reading. */
export function reportMarkdown(report: Report): string {
  const { run, metrics, control, checks } = report;
  const failed = checks.filter((entry) => entry.result === "FAIL").length;
  const lines: string[] = [
    "# Balance report",
    "",
    `Seed ${run.seed} · ${run.worlds.toLocaleString("en")} worlds of up to ${run.years} years · ${run.bots.population} bots a world · ruleset \`${run.rulesetHash}\` · engine \`${run.engineVersion}\``,
    "",
    failed === 0
      ? "Every target with data passed."
      : `**${failed} of ${checks.length} targets failed.**`,
    "",
    "## Targets",
    "",
    table(
      ["Target", "Result", "Measured", "Wanted"],
      checks.map((entry) => [entry.name, `**${entry.result}**`, entry.measured, entry.target]),
    ),
    "",
    "## How far worlds get",
    "",
    "The share of worlds that ever reached each era, the share of those reaching the era before that got through to it, and the middle year it was first reached.",
    "",
    table(
      ["Era", "Reached", "Got through from the era before", "Middle year"],
      Object.keys(metrics.eras.reachedShare)
        .filter((era) => Number(era) > 1)
        .map((era) => [
          `${era} ${eraName(era)}`,
          percent(metrics.eras.reachedShare[era]!),
          metrics.eras.passRate[era] === undefined ? "" : percent(metrics.eras.passRate[era]),
          metrics.eras.medianYear[era] ?? "never",
        ]),
    ),
    "",
    `Worlds fell back an era ${metrics.eras.meanRegressions} times each on average.`,
    "",
    "## World lifespans",
    "",
    `Shortest ${metrics.lifespans.min} years, middle ${metrics.lifespans.median}, nine in ten over by ${metrics.lifespans.p90}, longest ${metrics.lifespans.max}. ${metrics.lifespans.endedByExtinction.toLocaleString("en")} ended with nobody left alive; ${metrics.lifespans.stillGoing.toLocaleString("en")} were still going at year ${run.years}.`,
    "",
    bars(metrics.lifespans.histogram, (bin) => {
      const width = metrics.lifespans.max / metrics.lifespans.histogram.length;
      return `${Math.round(bin * width)}-${Math.round((bin + 1) * width)}`;
    }),
    "",
    "What took the most in the final year of the worlds that ended:",
    "",
    table(
      ["Cause", "Worlds"],
      Object.entries(metrics.lifespans.causes)
        .sort(([, a], [, b]) => b - a)
        .map(([cause, count]) => [cause.replace(/_/g, " "), count]),
    ),
    "",
    "## Die-off tolls",
    "",
    "The share of the living each die-off took, by what brought it on.",
    "",
    table(
      ["Trigger", "Die-offs", "Mean", "Median", "p10", "p90", "Largest"],
      Object.entries(metrics.tolls).map(([name, d]) => tollRow(name.replace(/_/g, " "), d)),
    ),
    "",
  ];
  for (const [name, counts] of Object.entries(metrics.tollHistograms)) {
    lines.push(
      `${name.replace(/_/g, " ")}:`,
      "",
      bars(counts, (bin) => `${(bin * 7.5).toFixed(1)}-${((bin + 1) * 7.5).toFixed(1)}%`),
      "",
    );
  }
  lines.push(
    "## Cataclysms",
    "",
    `${metrics.cataclysmFrequency.events.toLocaleString("en")} in ${metrics.simulatedYears.toLocaleString("en")} simulated years: ${metrics.cataclysmFrequency.per365Years} per 365 years.`,
    "",
    table(
      ["Tier", "Strikes", "Mean toll", "Median", "p10", "p90", "Largest"],
      Object.entries(metrics.cataclysms).map(([name, d]) => tollRow(name, d)),
    ),
    "",
    "## Who dies",
    "",
    "Counted only in years with a die-off or a cataclysm, among bots alive when that year began, so every kind faced the same events.",
    "",
    table(
      ["Bot", "Alive in those years", "Died", "Rate"],
      (["prepared", "follower", "unprepared", "lazy"] as const).map((type) => [
        type,
        metrics.deaths[type].alive.toLocaleString("en"),
        metrics.deaths[type].died.toLocaleString("en"),
        percent(metrics.deaths[type].rate, 2),
      ]),
    ),
    "",
    `Prepared to unprepared: ${metrics.deaths.ratio ?? "no data"}.`,
    "",
    "## Era timing when nothing goes wrong",
    "",
  );
  if (control) {
    lines.push(
      `${control.worlds} control worlds: no die-offs, cataclysms, collapses or breaks, and every bot prepared. ${control.regressed} fell back an era.`,
      "",
      table(
        ["Era", "First reached (middle)", "Earliest", "Latest"],
        Object.entries(control.firstReached).map(([era, years]) => [
          `${era} ${eraName(era)}`,
          years.median,
          years.min,
          years.max,
        ]),
      ),
      "",
    );
  } else {
    lines.push("No control run.", "");
  }
  return `${lines.join("\n")}`;
}

/** One row of a sweep: a value and the target metrics it gave. */
export interface SweepRow {
  value: number;
  report: Report;
}

export function sweepMarkdown(param: string, rows: readonly SweepRow[]): string {
  const first = rows[0]?.report.run;
  return [
    `# Sweep: \`${param}\``,
    "",
    first
      ? `Seed ${first.seed} · ${first.worlds.toLocaleString("en")} worlds a value, up to ${first.years} years · ${first.bots.population} bots a world · engine \`${first.engineVersion}\``
      : "",
    "",
    table(
      [
        param,
        "Cataclysms / 365 yrs",
        "Extinction-level every",
        "Prepared ratio",
        "Median lifespan",
        "Reached Present",
        "Reached Interstellar",
        "Mean die-off toll",
        "Targets failed",
      ],
      rows.map(({ value, report }) => {
        const m = report.metrics;
        const tolls = Object.values(m.tolls);
        const count = tolls.reduce((sum, d) => sum + d.count, 0);
        const mean = count > 0 ? tolls.reduce((sum, d) => sum + d.mean * d.count, 0) / count : 0;
        return [
          value,
          m.cataclysmFrequency.per365Years,
          m.extinctionLevel.everyYears === null ? "none" : `${m.extinctionLevel.everyYears} yrs`,
          m.deaths.ratio ?? "no data",
          m.lifespans.median,
          percent(m.eras.reachedShare[11] ?? 0),
          percent(m.eras.reachedShare[15] ?? 0),
          percent(mean),
          report.checks
            .filter((entry) => entry.result === "FAIL")
            .map((entry) => entry.name)
            .join("; ") || "none",
        ];
      }),
    ),
    "",
  ].join("\n");
}
