/**
 * Seeded randomness for the rules engine.
 *
 * Every random roll in the game comes from here, never from Math.random. A
 * generator is derived from the world's seed, the year and the name of the step
 * that is rolling, so:
 *
 * - resolving the same year again produces exactly the same rolls, and
 * - each step has its own stream, so adding a roll to one step never changes
 *   the outcome of another. Call order between steps does not matter.
 *
 * A step that rolls once per character should derive one generator per
 * character, for example `rngFor(seed, year, "selection:" + characterId)`.
 * Then a new player joining never changes anyone else's roll.
 *
 * The numbers in this file are fixed constants of the hash and generator
 * algorithms, not game values, so this file is exempt from the rules engine's
 * ban on numeric literals.
 */

export interface Rng {
  /** A number from 0 (inclusive) to 1 (exclusive). */
  next(): number;
  /** A whole number from min to max, both inclusive. */
  int(min: number, max: number): number;
  /** True with probability p. Always consumes exactly one number. */
  chance(p: number): boolean;
}

/** cyrb128: a stable 128-bit string hash. The same text always gives the same four words. */
function hash128(text: string): [number, number, number, number] {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < text.length; i++) {
    const k = text.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  return [h1 >>> 0, (h2 ^ h1) >>> 0, (h3 ^ h1) >>> 0, (h4 ^ h1) >>> 0];
}

/** sfc32: a small, fast generator with 128 bits of state. */
function sfc32(a: number, b: number, c: number, d: number): () => number {
  return () => {
    a |= 0;
    b |= 0;
    c |= 0;
    d |= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}

// Outputs discarded after seeding, so the first numbers used are well mixed.
const WARM_UP_ROUNDS = 15;

/**
 * The generator for one step of one year in one world.
 *
 * @param worldSeed The world's seed, from the worlds table.
 * @param year      The world year being resolved.
 * @param stepName  Which step is rolling, for example "cataclysm" or "births".
 */
export function rngFor(worldSeed: number, year: number, stepName: string): Rng {
  if (!Number.isSafeInteger(worldSeed)) throw new RangeError("worldSeed must be a whole number");
  if (!Number.isSafeInteger(year)) throw new RangeError("year must be a whole number");
  if (stepName.length === 0) throw new RangeError("stepName must not be empty");

  // The separator cannot appear in the two numbers, so distinct inputs never collide.
  const generate = sfc32(...hash128(`${worldSeed}|${year}|${stepName}`));
  for (let i = 0; i < WARM_UP_ROUNDS; i++) generate();

  const next = () => generate();

  return {
    next,
    int(min, max) {
      if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min > max) {
        throw new RangeError("int(min, max) needs whole numbers with min <= max");
      }
      return min + Math.floor(next() * (max - min + 1));
    },
    chance(p) {
      // Consume a number even when the answer is certain, so the stream stays
      // aligned whatever the ruleset's values are.
      return next() < p;
    },
  };
}
