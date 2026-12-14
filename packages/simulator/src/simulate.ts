import { measure, measureControl, type Targets } from "./metrics";
import { type Report, type SweepRow, buildReport } from "./report";
import { playBatch } from "./run";
import { type Setup, controlSetup, withParam } from "./settings";

export interface SimulateOptions {
  seed: number;
  worlds: number;
  /** Worlds in the no-regression control run. 0 leaves it out. */
  controlWorlds: number;
  threads?: number;
  workerFile?: string;
}

/** Plays a batch and its control, and measures both against the targets. */
export async function simulate(
  setup: Setup,
  targets: Targets,
  options: SimulateOptions,
): Promise<Report> {
  const records = await playBatch(setup, options);
  const control =
    options.controlWorlds > 0
      ? measureControl(
          await playBatch(controlSetup(setup), { ...options, worlds: options.controlWorlds }),
        )
      : null;
  return buildReport({ seed: options.seed, setup, metrics: measure(records), control, targets });
}

/** The four numbers that most shape how the game feels, and the values to try for each. */
export const SWEEP_PRESETS: Record<string, { param: string; values: number[] }> = {
  "cataclysm-chance": { param: "cataclysm.dailyChance", values: [0.004, 0.008, 0.012] },
  "die-off-size": { param: "sim.dieOffScale", values: [0.75, 1, 1.25] },
  "skill-cost": { param: "sim.skillCostScale", values: [0.5, 1, 2] },
  "missed-turns": { param: "risk.missedTurnMultiplier", values: [1.5, 2, 3] },
};

/** The same batch of seeds, once for each value of one parameter. */
export async function sweep(
  setup: Setup,
  targets: Targets,
  param: string,
  values: readonly number[],
  options: SimulateOptions,
): Promise<SweepRow[]> {
  const rows: SweepRow[] = [];
  for (const value of values) {
    rows.push({ value, report: await simulate(withParam(setup, param, value), targets, options) });
  }
  return rows;
}
