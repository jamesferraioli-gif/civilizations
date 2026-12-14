#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isMainThread } from "node:worker_threads";
import { RULESET_DEFAULTS, type Ruleset, parseRuleset } from "@civ/rules";
import { Command, InvalidArgumentError } from "commander";
import { DEFAULT_MIX, parseBotMix } from "./bots";
import type { Targets } from "./metrics";
import { reportJson, reportMarkdown, sweepMarkdown } from "./report";
// Also what a worker thread runs: importing it is what makes this file a worker.
import "./run";
import { defaultSetup } from "./settings";
import { SWEEP_PRESETS, simulate, sweep } from "./simulate";

/**
 * simulate: plays thousands of worlds through the rules engine and writes a
 * tuning report. See docs/balance-simulator.md.
 *
 * It reads a ruleset and writes files. It never opens a database or a network
 * connection, and it never changes the game's active ruleset.
 */

const here = dirname(fileURLToPath(import.meta.url));
const readJson = (path: string): unknown => JSON.parse(readFileSync(resolve(path), "utf8"));
const whole = (name: string, min: number) => (text: string) => {
  const value = Number(text);
  if (!Number.isInteger(value) || value < min) {
    throw new InvalidArgumentError(`${name} must be a whole number, ${min} or more.`);
  }
  return value;
};

interface Common {
  worlds: number;
  years: number;
  seed: number;
  ruleset?: string;
  bots?: string;
  targets?: string;
  out: string;
  threads?: number;
  controlWorlds: number;
}

function common(command: Command, worlds: number): Command {
  return command
    .option("--worlds <n>", "how many worlds to play", whole("--worlds", 1), worlds)
    .option("--years <n>", "the last year of each world", whole("--years", 1), 1000)
    .option("--seed <n>", "world i uses this seed plus i", whole("--seed", 0), 42)
    .option("--ruleset <path>", "a ruleset JSON file (default: the built-in defaults)")
    .option("--bots <path>", "a bot mix JSON file (default: bots/average.json)")
    .option("--targets <path>", "a targets JSON file (default: targets.json)")
    .option("--out <dir>", "where the report is written", "report")
    .option("--threads <n>", "threads to use (default: every core)", whole("--threads", 1))
    .option(
      "--control-worlds <n>",
      "worlds in the no-regression control run; 0 leaves it out",
      whole("--control-worlds", 0),
      20,
    );
}

function load(options: Common) {
  // The same shape as the config column of ruleset_versions, checked the same way.
  const ruleset: Ruleset = options.ruleset
    ? parseRuleset(readJson(options.ruleset))
    : (RULESET_DEFAULTS as Ruleset);
  const mix = options.bots ? parseBotMix(readJson(options.bots)) : DEFAULT_MIX;
  const targets = readJson(options.targets ?? join(here, "..", "targets.json")) as Targets;
  return {
    setup: defaultSetup(ruleset, mix, options.years),
    targets,
    run: {
      seed: options.seed,
      worlds: options.worlds,
      controlWorlds: options.controlWorlds,
      threads: options.threads,
    },
  };
}

function write(dir: string, name: string, text: string): string {
  mkdirSync(resolve(dir), { recursive: true });
  const path = join(resolve(dir), name);
  writeFileSync(path, text);
  return path;
}

async function main(argv: string[]): Promise<void> {
  const program = new Command("simulate").description(
    "Plays complete worlds through the rules engine with scripted players and writes a tuning report.",
  );

  // The default command, so `simulate --worlds 2000` needs no command name.
  common(
    program
      .command("run", { isDefault: true })
      .description("Plays a batch of worlds and writes report.json and report.md."),
    2000,
  ).action(async (options: Common) => {
    const { setup, targets, run } = load(options);
    const report = await simulate(setup, targets, run);
    write(options.out, "report.json", reportJson(report));
    const page = write(options.out, "report.md", reportMarkdown(report));
    for (const entry of report.checks) {
      console.log(
        `${entry.result.padEnd(7)} ${entry.name}: ${entry.measured} (wanted ${entry.target})`,
      );
    }
    console.log(`Report written to ${page}`);
  });

  common(
    program
      .command("sweep")
      .description("Plays the same seeds once for each value of one parameter and compares them.")
      .option("--param <path>", "a dotted ruleset path, sim.dieOffScale or sim.skillCostScale")
      .option("--values <list>", "comma-separated values to try", (text: string) =>
        text.split(",").map((part) => {
          const value = Number(part);
          if (part.trim() === "" || !Number.isFinite(value)) {
            throw new InvalidArgumentError("--values must be numbers separated by commas.");
          }
          return value;
        }),
      )
      .option(
        "--preset <name>",
        `one of ${Object.keys(SWEEP_PRESETS).join(", ")}, or "feel" for all four`,
      ),
    200,
  ).action(async (options: Common & { param?: string; values?: number[]; preset?: string }) => {
    const { setup, targets, run } = load(options);
    const jobs =
      options.preset === "feel"
        ? Object.values(SWEEP_PRESETS)
        : options.preset
          ? [SWEEP_PRESETS[options.preset]]
          : options.param && options.values
            ? [{ param: options.param, values: options.values }]
            : [];
    if (jobs.length === 0 || jobs.some((job) => !job)) {
      throw new Error("Give --param and --values, or --preset with a known name.");
    }
    for (const job of jobs) {
      const rows = await sweep(setup, targets, job!.param, job!.values, run);
      const name = job!.param.replace(/[^a-zA-Z0-9]+/g, "-");
      write(
        options.out,
        `sweep-${name}.json`,
        `${JSON.stringify({ param: job!.param, rows: rows.map((row) => ({ value: row.value, checks: row.report.checks, metrics: row.report.metrics })) }, null, 2)}\n`,
      );
      const page = write(options.out, `sweep-${name}.md`, sweepMarkdown(job!.param, rows));
      console.log(`Sweep of ${job!.param} written to ${page}`);
    }
  });

  await program.parseAsync(argv);
}

// A worker thread loads this file only to play worlds: it has no command line.
if (isMainThread) {
  main(process.argv).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
