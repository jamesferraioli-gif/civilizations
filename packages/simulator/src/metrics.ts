import type { WorldRecord } from "./driver";

/**
 * The numbers a batch of worlds comes down to, and whether each is on target.
 *
 * Every target lives in targets.json, so a target can be changed without
 * touching code.
 */

export interface Targets {
  cataclysmsPer365Years: { min: number; max: number };
  /** Extinction-level cataclysms: one every `target` simulated years, give or take `tolerance`. */
  extinctionLevelEveryYears: { target: number; tolerance: number };
  /** A prepared bot's chance of dying in a die-off, over an unprepared bot's. */
  preparedDeathRatio: { min: number; max: number };
  /** The year the Present is first reached when nothing goes wrong. */
  presentReachedYear: { min: number; max: number };
  /** The share of worlds that ever reach the last era. */
  reachedInterstellarShare: { min: number; max: number };
  /** From this era on, each era must be no easier to reach than the one before. */
  eachEraHarder: { from: number };
}

export interface Distribution {
  count: number;
  mean: number;
  median: number;
  p10: number;
  p90: number;
  max: number;
}

export interface Check {
  name: string;
  /** PASS, FAIL, or NO DATA when there was nothing to measure. */
  result: "PASS" | "FAIL" | "NO DATA";
  measured: string;
  target: string;
}

const PRESENT = 11;
const LAST_ERA = 15;
const round = (value: number, places = 6) => {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
};

/** The value a share of the way through a sorted list. */
export function percentile(sorted: readonly number[], share: number): number {
  if (sorted.length === 0) return 0;
  const at = Math.min(Math.max(Math.ceil(share * sorted.length) - 1, 0), sorted.length - 1);
  return sorted[at]!;
}

export function distribution(values: readonly number[]): Distribution {
  const sorted = [...values].sort((a, b) => a - b);
  const total = sorted.reduce((sum, value) => sum + value, 0);
  return {
    count: sorted.length,
    mean: round(sorted.length > 0 ? total / sorted.length : 0),
    median: round(percentile(sorted, 0.5)),
    p10: round(percentile(sorted, 0.1)),
    p90: round(percentile(sorted, 0.9)),
    max: round(sorted[sorted.length - 1] ?? 0),
  };
}

/** Ten equal bins from 0 to the largest value, for a histogram. */
export function histogram(values: readonly number[], bins = 10, top?: number): number[] {
  const counts = Array.from({ length: bins }, () => 0);
  const max = top ?? Math.max(...values, 0);
  if (max <= 0) return counts;
  for (const value of values) {
    counts[Math.min(Math.floor((value / max) * bins), bins - 1)]!++;
  }
  return counts;
}

export interface Metrics {
  worlds: number;
  simulatedYears: number;
  tolls: Record<string, Distribution>;
  tollHistograms: Record<string, number[]>;
  cataclysms: Record<string, Distribution>;
  cataclysmFrequency: { events: number; per365Years: number };
  extinctionLevel: {
    events: number;
    /** One every this many simulated years. Null when none struck. */
    everyYears: number | null;
    /** The same, at the two ends of a 95% interval. Wide means too few worlds to say. */
    interval95: [number | null, number | null];
  };
  deaths: {
    prepared: { alive: number; died: number; rate: number };
    unprepared: { alive: number; died: number; rate: number };
    follower: { alive: number; died: number; rate: number };
    lazy: { alive: number; died: number; rate: number };
    /** Prepared over unprepared, in the same years of the same worlds. Null with no data. */
    ratio: number | null;
  };
  lifespans: {
    min: number;
    median: number;
    p90: number;
    max: number;
    endedByExtinction: number;
    stillGoing: number;
    histogram: number[];
    /** What ended the worlds that ended, by cause. */
    causes: Record<string, number>;
  };
  eras: {
    /** The share of worlds that ever reached each era. */
    reachedShare: Record<string, number>;
    /** Of the worlds that reached the era before, the share that reached this one. */
    passRate: Record<string, number>;
    /** The middle year it was first reached, among worlds that reached it. */
    medianYear: Record<string, number>;
    meanRegressions: number;
  };
}

export function measure(records: readonly WorldRecord[]): Metrics {
  const worlds = records.length;
  const simulatedYears = records.reduce((sum, record) => sum + record.years, 0);
  const gather = (pick: (record: WorldRecord) => Record<string, number[]>) => {
    const all: Record<string, number[]> = {};
    for (const record of records) {
      for (const [key, values] of Object.entries(pick(record))) (all[key] ??= []).push(...values);
    }
    return Object.fromEntries(Object.entries(all).sort(([a], [b]) => a.localeCompare(b)));
  };
  const tolls = gather((record) => record.tolls);
  const strikes = gather((record) => record.cataclysms);
  const cataclysmEvents = Object.values(strikes).reduce((sum, values) => sum + values.length, 0);
  const extinctionEvents = strikes.extinction?.length ?? 0;
  // A count of rare events: about 95% of the time the true count is within two square roots.
  const spread = 1.96 * Math.sqrt(extinctionEvents);
  const every = (events: number) => (events > 0 ? round(simulatedYears / events, 1) : null);

  const exposure = (type: keyof WorldRecord["exposure"]) => {
    const alive = records.reduce((sum, record) => sum + record.exposure[type].alive, 0);
    const died = records.reduce((sum, record) => sum + record.exposure[type].died, 0);
    return { alive, died, rate: round(alive > 0 ? died / alive : 0) };
  };
  const prepared = exposure("prepared");
  const unprepared = exposure("unprepared");

  const lifespans = records.map((record) => record.years).sort((a, b) => a - b);
  const causes: Record<string, number> = {};
  for (const record of records) {
    if (record.cause) causes[record.cause] = (causes[record.cause] ?? 0) + 1;
  }

  const reachedShare: Record<string, number> = {};
  const passRate: Record<string, number> = {};
  const medianYear: Record<string, number> = {};
  let before = worlds;
  for (let era = 1; era <= LAST_ERA; era++) {
    const years = records
      .map((record) => record.reached[era])
      .filter((year): year is number => year !== undefined)
      .sort((a, b) => a - b);
    reachedShare[era] = round(worlds > 0 ? years.length / worlds : 0);
    if (era > 1) passRate[era] = round(before > 0 ? years.length / before : 0);
    if (years.length > 0) medianYear[era] = percentile(years, 0.5);
    before = years.length;
  }

  return {
    worlds,
    simulatedYears,
    tolls: Object.fromEntries(
      Object.entries(tolls).map(([key, values]) => [key, distribution(values)]),
    ),
    tollHistograms: Object.fromEntries(
      Object.entries(tolls).map(([key, values]) => [key, histogram(values, 10, 0.75)]),
    ),
    cataclysms: Object.fromEntries(
      Object.entries(strikes).map(([key, values]) => [key, distribution(values)]),
    ),
    cataclysmFrequency: {
      events: cataclysmEvents,
      per365Years: round(simulatedYears > 0 ? (cataclysmEvents / simulatedYears) * 365 : 0, 3),
    },
    extinctionLevel: {
      events: extinctionEvents,
      everyYears: every(extinctionEvents),
      interval95: [every(extinctionEvents + spread), every(Math.max(extinctionEvents - spread, 0))],
    },
    deaths: {
      prepared,
      unprepared,
      follower: exposure("follower"),
      lazy: exposure("lazy"),
      ratio:
        prepared.alive > 0 && unprepared.died > 0
          ? round(prepared.rate / unprepared.rate, 3)
          : null,
    },
    lifespans: {
      min: lifespans[0] ?? 0,
      median: percentile(lifespans, 0.5),
      p90: percentile(lifespans, 0.9),
      max: lifespans[lifespans.length - 1] ?? 0,
      endedByExtinction: records.filter((record) => record.ended === "extinct").length,
      stillGoing: records.filter((record) => record.ended === "horizon").length,
      histogram: histogram(lifespans),
      causes: Object.fromEntries(Object.entries(causes).sort(([a], [b]) => a.localeCompare(b))),
    },
    eras: {
      reachedShare,
      passRate,
      medianYear,
      meanRegressions: round(
        worlds > 0 ? records.reduce((sum, record) => sum + record.regressions, 0) / worlds : 0,
        3,
      ),
    },
  };
}

/** The no-regression control: when each era is first reached if nothing goes wrong. */
export interface ControlMetrics {
  worlds: number;
  firstReached: Record<string, { min: number; median: number; max: number }>;
  /** Worlds that fell back an era. The control is only a control if this is 0. */
  regressed: number;
}

export function measureControl(records: readonly WorldRecord[]): ControlMetrics {
  const firstReached: ControlMetrics["firstReached"] = {};
  for (let era = 2; era <= LAST_ERA; era++) {
    const years = records
      .map((record) => record.reached[era])
      .filter((year): year is number => year !== undefined)
      .sort((a, b) => a - b);
    if (years.length === 0) continue;
    firstReached[era] = {
      min: years[0]!,
      median: percentile(years, 0.5),
      max: years[years.length - 1]!,
    };
  }
  return {
    worlds: records.length,
    firstReached,
    regressed: records.filter((record) => record.regressions > 0).length,
  };
}

const share = (value: number) => `${round(value * 100, 1)}%`;

/** Each founder target, measured. */
export function check(metrics: Metrics, control: ControlMetrics | null, targets: Targets): Check[] {
  const within = (value: number, min: number, max: number) => value >= min && value <= max;
  const checks: Check[] = [];

  const frequency = metrics.cataclysmFrequency.per365Years;
  checks.push({
    name: "Cataclysms per 365 years",
    result:
      metrics.simulatedYears === 0
        ? "NO DATA"
        : within(frequency, targets.cataclysmsPer365Years.min, targets.cataclysmsPer365Years.max)
          ? "PASS"
          : "FAIL",
    measured: `${frequency} (${metrics.cataclysmFrequency.events} in ${metrics.simulatedYears.toLocaleString("en")} years)`,
    target: `${targets.cataclysmsPer365Years.min} to ${targets.cataclysmsPer365Years.max}`,
  });

  const { target, tolerance } = targets.extinctionLevelEveryYears;
  const every = metrics.extinctionLevel.everyYears;
  const [soonest, latest] = metrics.extinctionLevel.interval95;
  checks.push({
    name: "Extinction-level cataclysms",
    result:
      every === null
        ? "NO DATA"
        : within(every, target * (1 - tolerance), target * (1 + tolerance))
          ? "PASS"
          : "FAIL",
    measured:
      every === null
        ? `none in ${metrics.simulatedYears.toLocaleString("en")} years`
        : `one every ${every} years (${metrics.extinctionLevel.events} events; 95% interval ${soonest ?? "?"} to ${latest ?? "never"})`,
    target: `one every ${target} years, within ${share(tolerance)}`,
  });

  const ratio = metrics.deaths.ratio;
  checks.push({
    name: "Prepared-to-unprepared death ratio",
    result:
      ratio === null
        ? "NO DATA"
        : within(ratio, targets.preparedDeathRatio.min, targets.preparedDeathRatio.max)
          ? "PASS"
          : "FAIL",
    measured:
      ratio === null
        ? "no die-off took both kinds"
        : `${ratio} (prepared ${share(metrics.deaths.prepared.rate)}, unprepared ${share(metrics.deaths.unprepared.rate)} a die-off year)`,
    target: `${targets.preparedDeathRatio.min} to ${targets.preparedDeathRatio.max}`,
  });

  const present = control?.firstReached[PRESENT];
  checks.push({
    name: "Present reached, no-regression control",
    result: !present
      ? control
        ? "FAIL"
        : "NO DATA"
      : within(present.min, targets.presentReachedYear.min, targets.presentReachedYear.max) &&
          within(present.max, targets.presentReachedYear.min, targets.presentReachedYear.max)
        ? "PASS"
        : "FAIL",
    measured: !present
      ? control
        ? "never reached in the control run"
        : "no control run"
      : `year ${present.median} (from ${present.min} to ${present.max} across ${control!.worlds} worlds)`,
    target: `year ${targets.presentReachedYear.min} to ${targets.presentReachedYear.max}`,
  });

  const last = metrics.eras.reachedShare[LAST_ERA] ?? 0;
  checks.push({
    name: "Worlds reaching Interstellar",
    result:
      metrics.worlds === 0
        ? "NO DATA"
        : within(last, targets.reachedInterstellarShare.min, targets.reachedInterstellarShare.max)
          ? "PASS"
          : "FAIL",
    measured: `${share(last)} (${Math.round(last * metrics.worlds)} of ${metrics.worlds})`,
    target: `${share(targets.reachedInterstellarShare.min)} to ${share(targets.reachedInterstellarShare.max)}`,
  });

  // From the given era on, a smaller share should get through each era than the last.
  const easier: string[] = [];
  for (let era = targets.eachEraHarder.from + 1; era <= LAST_ERA; era++) {
    const now = metrics.eras.passRate[era];
    const prior = metrics.eras.passRate[era - 1];
    const tried = Math.round((metrics.eras.reachedShare[era - 1] ?? 0) * metrics.worlds);
    // Too few worlds got this far to tell one era's odds from the next.
    if (now === undefined || prior === undefined || tried < 30) continue;
    // Allow for chance: about two standard errors of a share measured on this many worlds.
    const slack = 2 * Math.sqrt((prior * (1 - prior)) / tried);
    if (now > prior + slack) easier.push(`era ${era} (${share(now)} after ${share(prior)})`);
  }
  checks.push({
    name: "Each era harder to reach than the last",
    result: metrics.worlds === 0 ? "NO DATA" : easier.length === 0 ? "PASS" : "FAIL",
    measured:
      easier.length === 0 ? "no era easier than the one before" : `easier: ${easier.join(", ")}`,
    target: `from era ${targets.eachEraHarder.from} on`,
  });
  return checks;
}
