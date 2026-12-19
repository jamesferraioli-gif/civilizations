import { peopleByRegion, pickBirthRegion } from "../regions/engine";
import { crowdingCapacity } from "./attrition";
import type { Ruleset } from "../ruleset/schema";
import { combinedModifiers } from "./modifiers";
import type { YearStepHandler } from "./pipeline";
import { type YearQueueEntry, type YearState, livingCharacters, withSummary } from "./state";

/**
 * Births: who comes out of the queue this year.
 *
 * Births follow the living population, not the empty space under the cap. That
 * is what makes a nearly extinct world recover slowly, and what turns a die-off
 * into a baby boom only as fast as the survivors can raise one.
 */

/** The era's own cap, whoever is playing. */
function eraCap(ruleset: Ruleset, era: number): number {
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
 * Most characters that may be alive at once in the given era.
 *
 * A world opened after a wipe-out is sized for the people then playing, so that
 * all of them can get back in: its cap is never below that number, in any era.
 * `sizedFor` is that number; missing or null for a world of the ordinary size.
 */
export function populationCap(ruleset: Ruleset, era: number, sizedFor?: number | null): number {
  return Math.max(eraCap(ruleset, era), sizedFor ?? 0);
}

/**
 * The cap as it stands this year: the era's, times whatever lasting effects
 * are running (strangers welcomed raise it; an ice age lowers it).
 */
export function currentPopulationCap(
  state: Pick<YearState, "world" | "modifiers">,
  ruleset: Ruleset,
): number {
  const cap = populationCap(ruleset, state.world.era, state.world.sizedFor);
  return Math.max(Math.round(cap * combinedModifiers(state).populationCap), 0);
}

/**
 * How many times larger than an ordinary world this one is: 1 for an ordinary
 * world, 5 for one sized for five times the first era's cap. Every limit that
 * is written as a number of people (the homeland's room, the size a tribal
 * council holds together) is multiplied by it, so a large world is no more
 * crowded or strained than a small one at the same stage.
 */
export function worldScale(ruleset: Ruleset, sizedFor?: number | null): number {
  const ordinary = eraCap(ruleset, 1);
  if (ordinary <= 0) return 1;
  return Math.max((sizedFor ?? 0) / ordinary, 1);
}

/** Whether a year falls in the baby boom at the start of a new era (never era 1). */
export function isNewAge(
  world: {
    year: number;
    era: number;
    eraStartedYear?: number | null;
    transition?: { era: number } | null;
  },
  ruleset: Ruleset,
): boolean {
  const started = world.eraStartedYear;
  if (world.era <= 1 || started === null || started === undefined) return false;
  // The boom lasts the era's first years, and as long as its transition does.
  if (world.transition && world.transition.era === world.era) return true;
  // The era began during the year `started`, after that year's births: the boom
  // is counted from the year after.
  return world.year > started && world.year - started <= ruleset.births.newAgeYears;
}

/**
 * A world is young until it has first had `openBelow` people alive at once.
 * While young, nobody waits. Once grown up, falling below that number is a
 * crisis: the door stays shut and recovery is slow, so collapse is real.
 */
export function isYoungWorld(living: number, peakLiving: number, openBelow: number): boolean {
  return Math.max(living, peakLiving) < openBelow;
}

/**
 * How many may be born this year. In order:
 *
 * 1. What the living can bear: the yearly rate times their number, rounded up.
 *    When there are too few for that to reach one, the ruleset's minimum; when
 *    there is nobody at all, the founding band.
 * 2. Plus a share of the queue, so a long line clears faster.
 * 3. Times the new-age multiplier, in the first years of a new era.
 * 4. No more than the growth ceiling (a share of the living, also multiplied in
 *    a new age) and never below step 1, so the world grows at most so fast.
 * 5. No more than the ruleset's most for any one year.
 * 5a. Times shortfallBirthShare in a year the food ran short, and times
 *    unrestBirthShare while stability is below the floor: hard years have few
 *    children. Rounded up, so unrest still lets one through; a share of 0 lets none.
 * 6. While fewer than `openBelow` are living, at least enough to reach it, but
 *    only while the world is young: until it has first had that many alive.
 * 7. Never more than the room under the cap or the length of the queue.
 */
export function birthsAllowed(
  input: {
    living: number;
    cap: number;
    queueLength: number;
    newAge?: boolean;
    /** The most ever alive at once. The open door closes for good once it reaches openBelow. */
    peakLiving?: number;
    /** The food ran short this year. */
    shortfall?: boolean;
    /** Stability is below the floor. */
    unrest?: boolean;
    /** What a baby boom multiplies the year's births by. Missing: 1. */
    boom?: number;
  },
  ruleset: Ruleset,
): number {
  const {
    yearlyRate,
    minBirths,
    foundingBand,
    openBelow,
    queueShare,
    maxGrowthRate,
    newAgeMultiplier,
    maxBirthsPerYear,
  } = ruleset.births;
  const { living, queueLength } = input;
  const room = Math.max(input.cap - living, 0);
  // A share of a count, rounded up. The subtraction absorbs floating-point error,
  // so 140 x 0.05 rounds up to 7, not 8.
  const shareOf = (count: number, share: number) =>
    Math.ceil(count * share - count * Number.EPSILON);

  let bearable: number;
  if (living === 0) {
    bearable = foundingBand > 0 ? foundingBand : minBirths;
  } else {
    const expected = living * yearlyRate;
    const base = expected < 1 ? minBirths : shareOf(living, yearlyRate);
    // A new age and a baby boom each bring more children; together, more still.
    const boom = (input.newAge ? newAgeMultiplier : 1) * Math.max(input.boom ?? 1, 1);
    const wanted = Math.floor((base + shareOf(queueLength, queueShare)) * boom);
    const ceiling = Math.max(base, shareOf(living, maxGrowthRate * boom));
    bearable = Math.min(wanted, ceiling);
    if (input.shortfall) bearable = shareOf(bearable, ruleset.births.shortfallBirthShare);
    if (input.unrest) bearable = shareOf(bearable, ruleset.births.unrestBirthShare);
  }
  bearable = Math.min(bearable, maxBirthsPerYear);
  if (isYoungWorld(living, input.peakLiving ?? 0, openBelow) && living < openBelow) {
    bearable = Math.max(bearable, openBelow - living);
  }

  return Math.max(Math.min(room, bearable, queueLength), 0);
}

/**
 * Whether someone may be born right now, between years, without waiting: only
 * while fewer than `openBelow` are living, and only under the cap.
 */
export function isOpenForBirth(
  input: { living: number; cap: number; peakLiving?: number },
  ruleset: Ruleset,
): boolean {
  const { openBelow } = ruleset.births;
  return (
    isYoungWorld(input.living, input.peakLiving ?? 0, openBelow) &&
    input.living < openBelow &&
    input.living < input.cap
  );
}

/** Food that could not be found this year, from the tally. 0 before the tally runs. */
export function yearShortfall(state: YearState): number {
  const tally = state.summary.tally as { food?: { shortfall?: number } } | undefined;
  return tally?.food?.shortfall ?? 0;
}

/** The queue entries to admit this year: the front of the line, in order. */
export function admitFromQueue(state: YearState, ruleset: Ruleset): YearQueueEntry[] {
  const allowed = birthsAllowed(
    {
      living: livingCharacters(state).length,
      cap: currentPopulationCap(state, ruleset),
      queueLength: state.queue.length,
      newAge: isNewAge(state.world, ruleset),
      boom: combinedModifiers(state).births,
      peakLiving: state.world.peakLiving ?? 0,
      shortfall: yearShortfall(state) > 0,
      unrest: state.world.stability < ruleset.attrition.stabilityFloor,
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
    /** The most ever alive at once. */
    peakLiving?: number;
  },
  ruleset: Ruleset,
): (number | null)[] {
  const projected: (number | null)[] = [];
  let living = input.living;
  let peakLiving = Math.max(input.peakLiving ?? 0, living);
  let year = input.nextYear;

  while (projected.length < input.queueLength) {
    const births = birthsAllowed(
      { living, cap: input.cap, queueLength: input.queueLength - projected.length, peakLiving },
      ruleset,
    );
    if (births === 0) break;
    for (let born = 0; born < births; born++) projected.push(year);
    living += births;
    peakLiving = Math.max(peakLiving, living);
    year++;
  }
  while (projected.length < input.queueLength) projected.push(null);
  return projected;
}

/**
 * The births step. Each newborn goes to the discovered region with the most
 * free room when they are placed.
 */
export const births: YearStepHandler = {
  name: "births",
  run(state, { ruleset }) {
    const homeland = state.regions.find((region) => region.discovered);
    const admitted = homeland ? admitFromQueue(state, ruleset) : [];
    // Each newborn goes to the region with the most free room at that moment:
    // the count is kept up as they are placed, so they spread out.
    const rooms = state.regions
      .filter((region) => region.discovered)
      .map((region) => ({
        regionId: region.id,
        room: crowdingCapacity(state, region, ruleset),
      }));
    const people = peopleByRegion(state);
    const placed = admitted.map((entry) => {
      const regionId = pickBirthRegion(rooms, people) ?? homeland!.id;
      people.set(regionId, (people.get(regionId) ?? 0) + 1);
      return { lineageId: entry.lineageId, regionId };
    });
    return withSummary(
      {
        ...state,
        births: [...state.births, ...placed],
      },
      "births",
      {
        born: admitted.length,
        waiting: state.queue.length - admitted.length,
        populationCap: currentPopulationCap(state, ruleset),
        newAge: isNewAge(state.world, ruleset),
        // True while a baby boom from a windfall is running.
        ...(combinedModifiers(state).births > 1 ? { babyBoom: true } : {}),
        // Why fewer were born than usual, if they were: published so the year can explain itself.
        heldBack:
          yearShortfall(state) > 0
            ? "famine"
            : state.world.stability < ruleset.attrition.stabilityFloor
              ? "unrest"
              : null,
      },
    );
  },
};
