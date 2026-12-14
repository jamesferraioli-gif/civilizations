import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { RULESET_DEFAULTS, type Ruleset, SKILL_CATALOGUE } from "@civ/rules";
import { describe, expect, it } from "vitest";
import { type BotMix, BotMixError, DEFAULT_MIX, parseBotMix } from "./bots";
import { playWorld } from "./driver";
import {
  type Targets,
  check,
  distribution,
  histogram,
  measure,
  measureControl,
  percentile,
} from "./metrics";
import { buildReport, reportJson, reportMarkdown, sweepMarkdown } from "./report";
import { playBatch } from "./run";
import { controlSetup, defaultSetup, hashOf, withParam } from "./settings";
import { SWEEP_PRESETS, simulate, sweep } from "./simulate";

/**
 * The balance simulator. Small worlds and few of them, so the suite is quick:
 * what is tested is that it plays the real rules, measures correctly and
 * repeats exactly, not what the numbers come out as.
 */

const ruleset = RULESET_DEFAULTS as Ruleset;
const root = fileURLToPath(new URL("..", import.meta.url));
const targets = JSON.parse(readFileSync(join(root, "targets.json"), "utf8")) as Targets;
const small: BotMix = { ...DEFAULT_MIX, population: 60 };
const setup = defaultSetup(ruleset, small, 60);
const quick = { seed: 42, worlds: 6, controlWorlds: 2, threads: 1 };

describe("the world driver", () => {
  it("plays the same world from the same seed, and a different one from another", () => {
    const first = playWorld({ seed: 7, ...setup });
    expect(playWorld({ seed: 7, ...setup })).toEqual(first);
    const others = [8, 9, 10].map((seed) => playWorld({ seed, ...setup }));
    expect(
      others.some((other) => JSON.stringify(other.tolls) !== JSON.stringify(first.tolls)),
    ).toBe(true);
  });

  it("starts in the Stone Age in year 1 and leaves it by the real rules", () => {
    const record = playWorld({ seed: 3, ...setup });
    expect(record.reached[1]).toBe(1);
    expect(record.highestEra).toBeGreaterThanOrEqual(2);
    // Never before the Stone Age's minimum years.
    expect(record.reached[2]).toBeGreaterThanOrEqual(10);
    expect(record.peakLiving).toBeGreaterThan(20);
    expect(record.peakLiving).toBeLessThanOrEqual(60);
  });

  it("never lets an unprepared or lazy bot learn anything", () => {
    const everyone: BotMix = {
      ...small,
      shares: { prepared: 0, follower: 0, unprepared: 0.5, lazy: 0.5 },
    };
    let learned = 0;
    const record = playWorld({
      seed: 5,
      ...setup,
      mix: everyone,
      onYear: (after) => {
        learned += (after.learned ?? []).length;
        for (const character of after.characters) {
          if (character.submitted) expect(character.action).toBe("work");
        }
      },
    });
    expect(learned).toBe(0);
    // Nobody farms, so the Stone Age never ends.
    expect(record.highestEra).toBe(1);
  });

  it("ends a world when nobody is left alive, and says what took the most", () => {
    // Every era needs nearly everyone it ever had: any loss at all ends it.
    const brittle = withParam(setup, "collapse.baseShare", 0.99);
    const records = [1, 2, 3, 4].map((seed) => playWorld({ seed, ...brittle, years: 200 }));
    const ended = records.filter((record) => record.ended === "extinct");
    expect(ended.length).toBeGreaterThan(0);
    for (const record of ended) {
      expect(record.years).toBeLessThan(200);
      expect(record.cause).toBeTruthy();
    }
  });

  it("counts every kind of bot through the same die-off years", () => {
    const record = playWorld({ seed: 11, ...setup, years: 120 });
    const dieOffs =
      Object.values(record.tolls).flat().length + Object.values(record.cataclysms).flat().length;
    expect(dieOffs).toBeGreaterThan(0);
    for (const exposed of Object.values(record.exposure)) {
      expect(exposed.died).toBeLessThanOrEqual(exposed.alive);
    }
    for (const toll of Object.values(record.tolls).flat()) {
      expect(toll).toBeGreaterThan(0);
      expect(toll).toBeLessThanOrEqual(ruleset.attrition.stackingCap);
    }
  });
});

describe("the bot mix", () => {
  it("scales the shares to add up to 1", () => {
    const mix = parseBotMix({ population: 50, shares: { prepared: 2, unprepared: 2 } });
    expect(mix.shares).toEqual({ prepared: 0.5, follower: 0, unprepared: 0.5, lazy: 0 });
    expect(mix).toMatchObject({ population: 50, missedTurns: 0, lazyMissedTurns: 0.5 });
  });

  it("refuses a bad file by name", () => {
    expect(() => parseBotMix({ shares: { prepared: 1 } })).toThrow(BotMixError);
    expect(() => parseBotMix({ population: 10, shares: { wizard: 1 } })).toThrow(
      /unknown bot type "wizard"/,
    );
    expect(() => parseBotMix({ population: 10, shares: {} })).toThrow(/more than 0/);
    expect(() => parseBotMix({ population: 2.5, shares: { prepared: 1 } })).toThrow(/whole number/);
    expect(() => parseBotMix({ population: 10, missedTurns: 2, shares: { prepared: 1 } })).toThrow(
      /missedTurns/,
    );
  });

  it("ships three mixes that are valid", () => {
    for (const name of ["average", "careful", "careless"]) {
      const mix = parseBotMix(JSON.parse(readFileSync(join(root, "bots", `${name}.json`), "utf8")));
      expect(mix.population, name).toBeGreaterThan(0);
    }
  });
});

describe("changing one parameter", () => {
  it("changes a ruleset value by its dotted path, and nothing else", () => {
    const changed = withParam(setup, "cataclysm.dailyChance", 0.004);
    expect(changed.ruleset.cataclysm.dailyChance).toBe(0.004);
    expect(setup.ruleset.cataclysm.dailyChance).toBe(ruleset.cataclysm.dailyChance);
    expect({ ...changed.ruleset, cataclysm: ruleset.cataclysm }).toEqual(ruleset);
  });

  it("refuses a path that is not a number in the ruleset, or a value the game would refuse", () => {
    expect(() => withParam(setup, "cataclysm.nothing", 1)).toThrow(/No numeric ruleset parameter/);
    expect(() => withParam(setup, "nowhere.at.all", 1)).toThrow(/No ruleset parameter/);
    expect(() => withParam(setup, "cataclysm.dailyChance", 7)).toThrow();
  });

  it("scales every die-off and every skill cost through the two made-up parameters", () => {
    const larger = withParam(setup, "sim.dieOffScale", 1.25);
    expect(larger.eras[1]!.transitionSizeMax).toBeCloseTo(setup.eras[1]!.transitionSizeMax * 1.25);
    expect(larger.ruleset.attrition.otherTollMax).toBeCloseTo(
      ruleset.attrition.otherTollMax * 1.25,
    );
    const dearer = withParam(setup, "sim.skillCostScale", 2);
    const cost = (skills: typeof setup.skills, id: string) =>
      skills.find((skill) => skill.id === id)!;
    expect(cost(dearer.skills, "metalworking").cost).toBe(
      cost(SKILL_CATALOGUE, "metalworking").cost * 2,
    );
    expect(cost(dearer.skills, "farming").cost).toBe(0);
    expect(SWEEP_PRESETS["die-off-size"]!.param).toBe("sim.dieOffScale");
    expect(Object.keys(SWEEP_PRESETS)).toHaveLength(4);
  });

  it("hashes the same ruleset the same whatever order its keys are in", () => {
    expect(hashOf({ a: 1, b: { c: 2, d: 3 } })).toBe(hashOf({ b: { d: 3, c: 2 }, a: 1 }));
    expect(hashOf(ruleset)).not.toBe(
      hashOf(withParam(setup, "cataclysm.dailyChance", 0.004).ruleset),
    );
  });
});

describe("the control run", () => {
  it("has no die-offs, no cataclysms and no falls, and still climbs the eras", async () => {
    const records = await playBatch(controlSetup({ ...setup, years: 80 }), {
      seed: 1,
      worlds: 3,
      threads: 1,
    });
    for (const record of records) {
      expect(record.ended).toBe("horizon");
      expect(record.cataclysms).toEqual({});
      expect(record.tolls).toEqual({});
      expect(record.regressions).toBe(0);
      expect(record.highestEra).toBeGreaterThanOrEqual(3);
    }
    const control = measureControl(records);
    expect(control.regressed).toBe(0);
    expect(control.firstReached[2]!.min).toBeGreaterThanOrEqual(10);
  });
});

describe("the measurements", () => {
  it("works out a distribution: mean, median, the tenth and ninetieth, and the largest", () => {
    const values = [10, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    expect(distribution(values)).toEqual({
      count: 10,
      mean: 5.5,
      median: 5,
      p10: 1,
      p90: 9,
      max: 10,
    });
    expect(distribution([])).toEqual({ count: 0, mean: 0, median: 0, p10: 0, p90: 0, max: 0 });
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2);
    expect(histogram([0.05, 0.1, 0.7, 0.75], 10, 0.75)).toEqual([1, 1, 0, 0, 0, 0, 0, 0, 0, 2]);
  });

  /** A world that did exactly what is asked of it. */
  const world = (overrides: Partial<ReturnType<typeof playWorld>> = {}) => ({
    seed: 1,
    years: 365,
    ended: "horizon" as const,
    cause: null,
    highestEra: 1,
    finalEra: 1,
    reached: { 1: 1 },
    regressions: 0,
    peakLiving: 100,
    tolls: {},
    cataclysms: {},
    exposure: {
      prepared: { alive: 0, died: 0 },
      follower: { alive: 0, died: 0 },
      unprepared: { alive: 0, died: 0 },
      lazy: { alive: 0, died: 0 },
    },
    ...overrides,
  });
  const resultOf = (records: ReturnType<typeof world>[], name: string) =>
    check(measure(records), null, targets).find((entry) => entry.name === name)!;

  it("states cataclysms per 365 years, and fails outside 2 to 3", () => {
    const strikes = (count: number) => world({ cataclysms: { minor: Array(count).fill(0.07) } });
    const name = "Cataclysms per 365 years";
    expect(measure([strikes(2), strikes(3)]).cataclysmFrequency).toEqual({
      events: 5,
      per365Years: 2.5,
    });
    expect(resultOf([strikes(2)], name).result).toBe("PASS");
    expect(resultOf([strikes(3)], name).result).toBe("PASS");
    expect(resultOf([strikes(1)], name).result).toBe("FAIL");
    expect(resultOf([strikes(4)], name).result).toBe("FAIL");
  });

  it("states how often extinction-level cataclysms strike, with an interval, and fails outside a quarter either way", () => {
    const name = "Extinction-level cataclysms";
    // 2,920 years with one strike: exactly on target.
    const eight = Array.from({ length: 8 }, (_, index) =>
      world(index === 0 ? { cataclysms: { extinction: [0.6] } } : {}),
    );
    const metrics = measure(eight);
    expect(metrics.extinctionLevel.everyYears).toBe(2920);
    expect(metrics.extinctionLevel.interval95[0]).toBeLessThan(2920);
    expect(metrics.extinctionLevel.interval95[1]).toBeNull();
    expect(resultOf(eight, name).result).toBe("PASS");
    expect(resultOf(eight.slice(0, 4), name).result).toBe("FAIL");
    expect(resultOf([world()], name).result).toBe("NO DATA");
    expect(resultOf(eight, name).measured).toContain("95% interval");
  });

  it("gives the prepared-to-unprepared death ratio, and fails outside 0.4 to 0.6", () => {
    const name = "Prepared-to-unprepared death ratio";
    const died = (prepared: number, unprepared: number) =>
      world({
        exposure: {
          prepared: { alive: 1000, died: prepared },
          follower: { alive: 0, died: 0 },
          unprepared: { alive: 1000, died: unprepared },
          lazy: { alive: 0, died: 0 },
        },
      });
    expect(measure([died(50, 100)]).deaths.ratio).toBe(0.5);
    expect(resultOf([died(50, 100)], name).result).toBe("PASS");
    expect(resultOf([died(90, 100)], name).result).toBe("FAIL");
    expect(resultOf([died(20, 100)], name).result).toBe("FAIL");
    expect(resultOf([world()], name).result).toBe("NO DATA");
  });

  it("gives world lifespans and how many ended by extinction", () => {
    const records = [
      world({ years: 40, ended: "extinct", cause: "wipe_out" }),
      world({ years: 120, ended: "extinct", cause: "wipe_out" }),
      world({ years: 300, ended: "extinct", cause: "meteor_impact" }),
      world({ years: 1000 }),
    ];
    expect(measure(records).lifespans).toMatchObject({
      min: 40,
      median: 120,
      p90: 1000,
      max: 1000,
      endedByExtinction: 3,
      stillGoing: 1,
      causes: { meteor_impact: 1, wipe_out: 2 },
    });
  });

  it("gives the share reaching each era, and fails when the Present is outside 270 to 330 in the control", () => {
    const reached = (...years: number[]) =>
      world({ reached: Object.fromEntries(years.map((year, index) => [index + 1, year])) });
    const metrics = measure([reached(1, 12, 30), reached(1, 14), reached(1)]);
    expect(metrics.eras.reachedShare[2]).toBeCloseTo(2 / 3);
    expect(metrics.eras.passRate[3]).toBe(0.5);
    expect(metrics.eras.medianYear[2]).toBe(12);
    const present = (year: number) =>
      measureControl([
        world({ reached: { 1: 1, 11: year } }),
        world({ reached: { 1: 1, 11: year + 4 } }),
      ]);
    const name = "Present reached, no-regression control";
    const result = (year: number) =>
      check(metrics, present(year), targets).find((entry) => entry.name === name)!.result;
    expect(result(296)).toBe("PASS");
    expect(result(260)).toBe("FAIL");
    expect(result(329)).toBe("FAIL");
    expect(
      check(metrics, measureControl([world()]), targets).find((entry) => entry.name === name)!
        .result,
    ).toBe("FAIL");
  });

  it("fails when too many or too few worlds reach Interstellar", () => {
    const name = "Worlds reaching Interstellar";
    const worlds = (reaching: number) =>
      Array.from({ length: 200 }, (_, index) =>
        world(index < reaching ? { reached: { 1: 1, 15: 700 }, highestEra: 15 } : {}),
      );
    expect(resultOf(worlds(2), name).result).toBe("PASS");
    expect(resultOf(worlds(0), name).result).toBe("FAIL");
    expect(resultOf(worlds(30), name).result).toBe("FAIL");
  });
});

describe("the report", () => {
  it("is the same, byte for byte, from the same seed", async () => {
    const first = await simulate(setup, targets, quick);
    const again = await simulate(setup, targets, quick);
    expect(reportJson(again)).toBe(reportJson(first));
    const other = await simulate(setup, targets, { ...quick, seed: 43 });
    expect(reportJson(other)).not.toBe(reportJson(first));
  });

  it("names the seed, the ruleset and the engine at the top, and every target as a line", async () => {
    const report = await simulate(setup, targets, quick);
    expect(report.run).toMatchObject({ seed: 42, worlds: 6, years: 60, controlWorlds: 2 });
    expect(report.run.rulesetHash).toBe(hashOf(ruleset));
    expect(report.run.engineVersion).toMatch(/^[0-9a-f]{12}$/);
    const page = reportMarkdown(report);
    expect(page.split("\n")[2]).toContain(
      `Seed 42 · 6 worlds of up to 60 years · 60 bots a world · ruleset \`${report.run.rulesetHash}\``,
    );
    expect(report.checks.map((entry) => entry.name)).toEqual([
      "Cataclysms per 365 years",
      "Extinction-level cataclysms",
      "Prepared-to-unprepared death ratio",
      "Present reached, no-regression control",
      "Worlds reaching Interstellar",
      "Each era harder to reach than the last",
    ]);
    for (const entry of report.checks) {
      expect(["PASS", "FAIL", "NO DATA"]).toContain(entry.result);
      expect(page).toContain(`| ${entry.name} | **${entry.result}** |`);
    }
    for (const heading of [
      "## Die-off tolls",
      "## Cataclysms",
      "## Who dies",
      "## World lifespans",
    ]) {
      expect(page).toContain(heading);
    }
    // Nothing that changes from one run to the next.
    expect(reportJson(report)).not.toMatch(/"(date|time|host|threads|duration)"/i);
  });

  it("holds nothing but what the report is built from: a report of no worlds still renders", () => {
    const empty = buildReport({ seed: 1, setup, metrics: measure([]), control: null, targets });
    expect(empty.checks.every((entry) => entry.result === "NO DATA")).toBe(true);
    expect(reportMarkdown(empty)).toContain("No control run.");
  });

  it("sweeps one parameter: a row for each value, with the target metrics", async () => {
    const rows = await sweep(setup, targets, "cataclysm.dailyChance", [0, 0.05], {
      ...quick,
      controlWorlds: 0,
    });
    expect(rows.map((row) => row.value)).toEqual([0, 0.05]);
    expect(rows[0]!.report.metrics.cataclysmFrequency.events).toBe(0);
    expect(rows[1]!.report.metrics.cataclysmFrequency.events).toBeGreaterThan(0);
    const page = sweepMarkdown("cataclysm.dailyChance", rows);
    expect(page).toContain("# Sweep: `cataclysm.dailyChance`");
    expect(page.split("\n").filter((line) => /^\| (0|0\.05) \|/.test(line))).toHaveLength(2);
  });
});

describe("the command line", () => {
  const run = (args: string[]) =>
    execFileSync(process.execPath, ["--import", "tsx", join(root, "src/cli.ts"), ...args], {
      cwd: root,
      encoding: "utf8",
    });
  const smallMix = join(mkdtempSync(join(tmpdir(), "civ-sim-")), "bots.json");

  it(
    "writes byte-identical report.json files from two runs, across threads",
    { timeout: 120_000 },
    async () => {
      const { writeFileSync } = await import("node:fs");
      writeFileSync(
        smallMix,
        JSON.stringify({ population: 50, shares: { prepared: 1, unprepared: 1 } }),
      );
      const out = (name: string) => join(mkdtempSync(join(tmpdir(), "civ-sim-")), name);
      const [one, two, three] = [out("a"), out("b"), out("c")];
      const args = [
        "--worlds",
        "6",
        "--years",
        "50",
        "--seed",
        "42",
        "--control-worlds",
        "2",
        "--bots",
        smallMix,
      ];
      const printed = run([...args, "--out", one, "--threads", "2"]);
      run([...args, "--out", two, "--threads", "2"]);
      run([...args, "--out", three, "--threads", "1"]);
      const read = (dir: string) => readFileSync(join(dir, "report.json"), "utf8");
      expect(read(two)).toBe(read(one));
      // The same on one thread as on two.
      expect(read(three)).toBe(read(one));
      expect(JSON.parse(read(one)).run).toMatchObject({ seed: 42, worlds: 6, years: 50 });
      expect(readFileSync(join(one, "report.md"), "utf8")).toContain("# Balance report");
      expect(printed).toMatch(/Cataclysms per 365 years/);
    },
  );

  it("refuses a ruleset the game would refuse, naming the field", { timeout: 60_000 }, async () => {
    const { writeFileSync } = await import("node:fs");
    const bad = join(mkdtempSync(join(tmpdir(), "civ-sim-")), "ruleset.json");
    writeFileSync(
      bad,
      JSON.stringify({ ...ruleset, cataclysm: { ...ruleset.cataclysm, dailyChance: 9 } }),
    );
    let message = "";
    try {
      execFileSync(
        process.execPath,
        ["--import", "tsx", join(root, "src/cli.ts"), "--worlds", "1", "--ruleset", bad],
        {
          cwd: root,
          encoding: "utf8",
          stdio: "pipe",
        },
      );
    } catch (error) {
      message = String((error as { stderr?: string }).stderr);
    }
    expect(message).toContain("cataclysm.dailyChance");
  });
});
