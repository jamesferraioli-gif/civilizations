import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { type WorldRecord, playWorld } from "./driver";
import type { Setup } from "./settings";

/**
 * Plays a batch of worlds, across cores.
 *
 * World i of a batch uses seed S + i. Each world depends on nothing but its own
 * seed and the setup, and results are put back in seed order, so a batch gives
 * the same answer on one thread as on sixteen.
 */

interface Job {
  civSimulator: true;
  setup: Setup;
  seeds: number[];
}

export const playSeeds = (setup: Setup, seeds: readonly number[]): WorldRecord[] =>
  seeds.map((seed) => playWorld({ seed, ...setup }));

// In a worker thread this file is the entry: play the job and send it back.
if (!isMainThread && (workerData as Job | undefined)?.civSimulator) {
  const job = workerData as Job;
  parentPort!.postMessage(playSeeds(job.setup, job.seeds));
}

export interface BatchOptions {
  seed: number;
  worlds: number;
  /** How many threads. 1 plays every world on the calling thread. */
  threads?: number;
  /** The file a worker thread runs. Left out: this one. */
  workerFile?: string;
}

export async function playBatch(setup: Setup, options: BatchOptions): Promise<WorldRecord[]> {
  const seeds = Array.from({ length: options.worlds }, (_, index) => options.seed + index);
  const threads = Math.max(Math.min(options.threads ?? availableParallelism(), seeds.length), 1);
  if (threads === 1) return playSeeds(setup, seeds);

  // Dealt out like cards, so long and short worlds are spread evenly.
  const hands: number[][] = Array.from({ length: threads }, () => []);
  seeds.forEach((seed, index) => hands[index % threads]!.push(seed));
  const file = options.workerFile ?? fileURLToPath(import.meta.url);
  const played = await Promise.all(
    hands.map(
      (hand) =>
        new Promise<WorldRecord[]>((resolve, reject) => {
          const job: Job = { civSimulator: true, setup, seeds: hand };
          const worker = new Worker(file, { workerData: job });
          worker.once("message", resolve);
          worker.once("error", reject);
          worker.once("exit", (code) => {
            if (code !== 0) reject(new Error(`A simulator thread stopped with code ${code}`));
          });
        }),
    ),
  );
  return played.flat().sort((a, b) => a.seed - b.seed);
}
