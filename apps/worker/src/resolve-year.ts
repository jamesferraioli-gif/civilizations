import {
  type Database,
  type StepTiming,
  type Transaction,
  type YearResolvedEvent,
  announceYearResolved,
  findTickRun,
  getActiveRuleset,
  inTransaction,
  loadYearState,
  lockWorldForYear,
  markTickFailed,
  markTickFinished,
  markTickRunning,
  playBotTurns,
  revealSituation,
  saveYear,
  setYearSummaryEntry,
  syncBots,
  takeResolverLock,
} from "@civ/db";
import { type Ruleset, YEAR_STEP_ORDER, type YearStepRegistry, runYearStep } from "@civ/rules";

/**
 * Resolves one year of one world.
 *
 * The year is worked out in memory by the step handlers, in the fixed order,
 * and saved in a single transaction: every death, birth and gold payment, the
 * year's public result and the world moving to the next year are committed
 * together or not at all. Running it again for a year that is already resolved
 * changes nothing.
 */

export interface ResolveYearDeps {
  db: Database;
  /** The handlers for each step. See createStepRegistry in the rules engine. */
  registry: YearStepRegistry;
  /**
   * Chooses the situation the world faces in the year that is about to open,
   * and stores it. Called inside the resolving transaction, after the year has
   * been saved. What it returns is recorded in the year's result. Situations
   * arrive with a later part; left out, there is none.
   */
  revealSituation?: (
    tx: Transaction,
    next: { worldId: number; year: number; seed: number; era: number; ruleset: Ruleset },
  ) => Promise<unknown>;
  /**
   * True to draw each next year's situation from the era's deck. The deployed
   * worker does. Left out (and with no `revealSituation`), years have none.
   */
  situations?: boolean;
  /**
   * True to run computer-run lineages: keep their number to what the ruleset
   * asks, and have each play a human's turn. The deployed worker does. Left
   * out, a year is resolved with whoever is already there and nothing added.
   */
  bots?: boolean;
  now?: () => Date;
  /** Milliseconds from a steady clock, for timing steps. */
  clock?: () => number;
  log?: (entry: Record<string, unknown>) => void;
}

export type ResolveYearResult =
  | {
      status: "resolved";
      worldId: number;
      year: number;
      nextYear: number;
      deaths: number;
      births: number;
      living: number;
      steps: StepTiming[];
      /** Set when the year killed everyone: the number of the world that began in its place. */
      newWorldNumber: number | null;
    }
  /** The year had been resolved before this call. Nothing was changed. */
  | { status: "already_finished"; worldId: number; year: number }
  /** A step or the save failed. Nothing was changed, and the run is recorded as failed. */
  | { status: "failed"; worldId: number; year: number; error: string; steps: StepTiming[] }
  /** The world is missing or ended, or has not reached this year yet. */
  | { status: "not_resolvable"; worldId: number; year: number; reason: string };

/**
 * The deployed draw: a card from the era's deck, stored for the year about to
 * open. An era with no deck at all gives a quiet year and an alert in the log,
 * never a failed year.
 */
const drawNextSituation =
  (
    log: (entry: Record<string, unknown>) => void,
  ): NonNullable<ResolveYearDeps["revealSituation"]> =>
  async (tx, next) => {
    const drawn = await revealSituation(tx, next);
    if (drawn.missingDeck) {
      log({
        event: "situation.deck_missing",
        level: "error",
        worldId: next.worldId,
        year: next.year,
        era: next.era,
      });
    }
    // Public from this moment: what kind of year is coming, and the card's id.
    return { id: drawn.situationId, kind: drawn.kind };
  };

const errorText = (error: unknown) =>
  error instanceof Error ? (error.stack ?? error.message) : String(error);

export async function resolveYear(
  deps: ResolveYearDeps,
  worldId: number,
  year: number,
): Promise<ResolveYearResult> {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  const clock = deps.clock ?? (() => performance.now());
  const log = deps.log ?? (() => {});
  const base = { worldId, year };

  // First, in a short transaction of its own, close the year: record that it is
  // being resolved. The world's row is locked while the record is written, so no
  // action can slip in between, and from here on any submission is refused.
  const start = await inTransaction(db, async (tx) => {
    const standing = await lockWorldForYear(tx, worldId, year);
    if (standing.status === "open") await markTickRunning(tx, { worldId, year, now: now() });
    return standing;
  });
  if (start.status === "resolved") return { status: "already_finished", ...base };
  if (start.status === "no_world") {
    return { status: "not_resolvable", ...base, reason: "no such active world" };
  }
  if (start.status === "not_reached") {
    return {
      status: "not_resolvable",
      ...base,
      reason: `the world is still on year ${start.currentYear}`,
    };
  }

  // One ruleset for the whole year, read before the work starts.
  const steps: StepTiming[] = [];
  try {
    const active = await getActiveRuleset(db);

    const outcome = await inTransaction(db, async (tx) => {
      // A second resolver for this world waits here, and when it gets through
      // finds the year already resolved.
      await takeResolverLock(tx, worldId);
      const standing = await lockWorldForYear(tx, worldId, year);
      if (standing.status !== "open") return null;

      // Computer-run lineages: bring their number to what the humans now in
      // the game call for, then have the living ones play a human's turn each.
      // Both happen here, after the deadline, so they follow turns as finally
      // submitted, and inside this transaction, so a failed year leaves no trace.
      if (deps.bots) {
        const bots = { worldId, seed: standing.world.seed, year };
        const sync = await syncBots(tx, { ...bots, ruleset: active.ruleset, now: now() });
        const played = await playBotTurns(tx, bots);
        deps.log?.({ event: "bots.synced", worldId, year, ...sync, ...played });
      }

      const before = await loadYearState(tx, standing.world);
      let state = before;
      for (const step of YEAR_STEP_ORDER) {
        const startedAt = clock();
        try {
          state = runYearStep(state, step, deps.registry, active.ruleset);
        } finally {
          steps.push({ step, ms: Math.round(clock() - startedAt) });
        }
      }

      const nextYear = year + 1;
      const saved = await saveYear(tx, {
        before,
        after: state,
        ruleset: active,
        defaultAction: active.ruleset.turn.defaultAction,
        now: now(),
      });

      // A world that ended has no next year: the new world's first situation is
      // drawn when its own first year resolves.
      const reveal = deps.revealSituation ?? (deps.situations ? drawNextSituation(log) : null);
      const nextSituation =
        reveal && !saved.newWorld
          ? await reveal(tx, {
              worldId,
              year: nextYear,
              seed: standing.world.seed,
              // The era the world is in once this year is over: its deck is the one drawn from.
              era: state.world.era,
              ruleset: active.ruleset,
            })
          : null;
      if (nextSituation !== null && nextSituation !== undefined) {
        await setYearSummaryEntry(tx, worldId, year, "nextSituation", nextSituation);
      }

      await markTickFinished(tx, { worldId, year, now: now(), steps });
      // Delivered by Postgres only if and when this transaction commits.
      const event: YearResolvedEvent = saved.newWorld
        ? { worldId, year, nextYear: 1, worldEnded: true }
        : { worldId, year, nextYear };
      await announceYearResolved(tx, event);

      return { saved, nextYear: event.nextYear };
    });

    if (!outcome) return { status: "already_finished", ...base };

    const result: ResolveYearResult = {
      status: "resolved",
      ...base,
      nextYear: outcome.nextYear,
      deaths: outcome.saved.deaths,
      births: outcome.saved.births,
      living: outcome.saved.livingAtEnd,
      steps,
      newWorldNumber: outcome.saved.newWorld?.number ?? null,
    };
    log({ event: "year.resolved", ...result });
    return result;
  } catch (error) {
    // The transaction has rolled back: nothing of the year was saved. Record why,
    // outside it, so the failure is visible and the year can be run again.
    const text = errorText(error);
    await markTickFailed(db, { worldId, year, now: now(), error: text, steps });
    log({ event: "year.failed", ...base, error: text, steps });
    return { status: "failed", ...base, error: text, steps };
  }
}

/**
 * Runs a year again after a failed or interrupted run. For the admin console.
 * A failed run saved nothing, so this is the same as resolving it: the same
 * seed, year and step names give the same random numbers as the first attempt.
 */
export async function rerunYear(
  deps: ResolveYearDeps,
  worldId: number,
  year: number,
): Promise<ResolveYearResult> {
  const run = await findTickRun(deps.db, worldId, year);
  if (!run) {
    return { status: "not_resolvable", worldId, year, reason: "that year has never been run" };
  }
  return resolveYear(deps, worldId, year);
}
