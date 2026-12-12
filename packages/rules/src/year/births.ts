import type { Ruleset } from "../ruleset/schema";
import type { YearStepHandler } from "./pipeline";
import { type YearQueueEntry, type YearState, livingCharacters, withSummary } from "./state";

/**
 * Births: who comes out of the queue this year.
 *
 * Births follow the living population, not the empty space under the cap. That
 * is what makes a nearly extinct world recover slowly, and what turns a die-off
 * into a baby boom only as fast as the survivors can raise one.
 */

/** Most characters that may be alive at once in the given era. */
export function populationCap(ruleset: Ruleset, era: number): number {
  const caps = ruleset.births.populationCapByEra;
  let best = 0;
  let cap = 0;
  for (const key of Object.keys(caps)) {
    const from = Number(key);
    if (from <= era && from > best) {
      best = from;
      cap = caps[key] ?? 0;
    }
  }
  return cap;
}

/**
 * How many may be born this year.
 *
 * The smallest of: the room left under the cap, the queue's length, and what
 * the living can bear. What the living can bear is the yearly rate times their
 * number, rounded up. When there are too few for that to reach one, it is the
 * ruleset's minimum; when there is nobody at all, it is the founding band.
 * Below `openBelow` living, it is at least enough to reach that number: a small
 * world has no waiting.
 */
export function birthsAllowed(
  input: { living: number; cap: number; queueLength: number },
  ruleset: Ruleset,
): number {
  const { yearlyRate, minBirths, foundingBand, openBelow } = ruleset.births;
  const room = Math.max(input.cap - input.living, 0);

  let bearable: number;
  if (input.living === 0) {
    bearable = foundingBand > 0 ? foundingBand : minBirths;
  } else {
    const expected = input.living * yearlyRate;
    // The subtraction absorbs floating-point error, so 140 x 0.05 rounds up to 7, not 8.
    bearable = expected < 1 ? minBirths : Math.ceil(expected - input.living * Number.EPSILON);
  }

  if (input.living < openBelow) bearable = Math.max(bearable, openBelow - input.living);

  return Math.max(Math.min(room, bearable, input.queueLength), 0);
}

/**
 * Whether someone may be born right now, between years, without waiting: only
 * while fewer than `openBelow` are living, and only under the cap.
 */
export function isOpenForBirth(input: { living: number; cap: number }, ruleset: Ruleset): boolean {
  return input.living < ruleset.births.openBelow && input.living < input.cap;
}

/** The queue entries to admit this year: the front of the line, in order. */
export function admitFromQueue(state: YearState, ruleset: Ruleset): YearQueueEntry[] {
  const allowed = birthsAllowed(
    {
      living: livingCharacters(state).length,
      cap: populationCap(ruleset, state.world.era),
      queueLength: state.queue.length,
    },
    ruleset,
  );
  return state.queue.slice(0, allowed);
}

/**
 * An estimate of the year each place in the queue will be born, first in line
 * first. It plays births forward from the present population, assuming nobody
 * dies and nobody else joins, so it is a guide and never a promise. A place the
 * estimate cannot reach, because the world is full, is null.
 */
export function projectBirthYears(
  input: {
    queueLength: number;
    living: number;
    cap: number;
    /** The next year in which births will happen. */
    nextYear: number;
  },
  ruleset: Ruleset,
): (number | null)[] {
  const projected: (number | null)[] = [];
  let living = input.living;
  let year = input.nextYear;

  while (projected.length < input.queueLength) {
    const births = birthsAllowed(
      { living, cap: input.cap, queueLength: input.queueLength - projected.length },
      ruleset,
    );
    if (births === 0) break;
    for (let born = 0; born < births; born++) projected.push(year);
    living += births;
    year++;
  }
  while (projected.length < input.queueLength) projected.push(null);
  return projected;
}

/**
 * The births step. Newborns go to the homeland: the first discovered region.
 * Choosing between regions belongs to a later part.
 */
export const births: YearStepHandler = {
  name: "births",
  run(state, { ruleset }) {
    const homeland = state.regions.find((region) => region.discovered);
    const admitted = homeland ? admitFromQueue(state, ruleset) : [];
    return withSummary(
      {
        ...state,
        births: [
          ...state.births,
          ...admitted.map((entry) => ({ lineageId: entry.lineageId, regionId: homeland!.id })),
        ],
      },
      "births",
      {
        born: admitted.length,
        waiting: state.queue.length - admitted.length,
        populationCap: populationCap(ruleset, state.world.era),
      },
    );
  },
};
