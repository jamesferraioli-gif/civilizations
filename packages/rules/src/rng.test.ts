import { describe, expect, it } from "vitest";
import { rngFor } from "./rng";

const SEED = 123456789012;
const take = (count: number, next: () => number) => Array.from({ length: count }, () => next());

describe("rngFor", () => {
  it("gives identical sequences of 1000 numbers for the same seed, year and step", () => {
    const first = take(1000, rngFor(SEED, 41, "cataclysm").next);
    const second = take(1000, rngFor(SEED, 41, "cataclysm").next);
    expect(second).toEqual(first);
  });

  it("gives a different sequence when only the step name changes", () => {
    const cataclysm = take(1000, rngFor(SEED, 41, "cataclysm").next);
    const births = take(1000, rngFor(SEED, 41, "births").next);
    expect(births).not.toEqual(cataclysm);
    expect(births.filter((value, i) => value === cataclysm[i])).toHaveLength(0);
  });

  it("gives a different sequence when only the year changes", () => {
    const year41 = take(1000, rngFor(SEED, 41, "cataclysm").next);
    const year42 = take(1000, rngFor(SEED, 42, "cataclysm").next);
    expect(year42.filter((value, i) => value === year41[i])).toHaveLength(0);
  });

  it("gives a different sequence when only the world seed changes", () => {
    const one = take(1000, rngFor(SEED, 41, "cataclysm").next);
    const other = take(1000, rngFor(SEED + 1, 41, "cataclysm").next);
    expect(other.filter((value, i) => value === one[i])).toHaveLength(0);
  });

  it("keeps the births numbers the same whether or not cataclysm rolled first", () => {
    const birthsAlone = take(1000, rngFor(SEED, 41, "births").next);

    const cataclysm = rngFor(SEED, 41, "cataclysm");
    take(5000, cataclysm.next);
    const birthsAfter = take(1000, rngFor(SEED, 41, "births").next);
    expect(birthsAfter).toEqual(birthsAlone);

    // Interleaved: the two steps take turns drawing.
    const births = rngFor(SEED, 41, "births");
    const other = rngFor(SEED, 41, "cataclysm");
    const interleaved: number[] = [];
    for (let i = 0; i < 1000; i++) {
      other.next();
      interleaved.push(births.next());
      other.chance(0.5);
    }
    expect(interleaved).toEqual(birthsAlone);
  });

  it("does not confuse a year and a step name that join to the same text", () => {
    const a = take(10, rngFor(SEED, 1, "2births").next);
    const b = take(10, rngFor(SEED, 12, "births").next);
    expect(a).not.toEqual(b);
  });

  it("returns numbers from 0 up to but not including 1, spread evenly", () => {
    const values = take(200_000, rngFor(SEED, 7, "spread").next);
    expect(values.every((value) => value >= 0 && value < 1)).toBe(true);

    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    expect(mean).toBeGreaterThan(0.495);
    expect(mean).toBeLessThan(0.505);

    // Ten equal buckets should each hold close to a tenth of the values.
    const buckets = new Array<number>(10).fill(0);
    for (const value of values) buckets[Math.floor(value * 10)]!++;
    for (const count of buckets) {
      expect(count / values.length).toBeGreaterThan(0.095);
      expect(count / values.length).toBeLessThan(0.105);
    }
  });

  it("int returns whole numbers across the full inclusive range", () => {
    const rng = rngFor(SEED, 3, "tier");
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const value = rng.int(1, 6);
      expect(Number.isInteger(value)).toBe(true);
      seen.add(value);
    }
    expect([...seen].sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(rng.int(4, 4)).toBe(4);
    expect(() => rng.int(5, 4)).toThrowError(RangeError);
    expect(() => rng.int(0.5, 4)).toThrowError(RangeError);
  });

  it("chance fires at about the given rate, and never or always at 0 and 1", () => {
    const rng = rngFor(SEED, 9, "cataclysm");
    const days = 400_000;
    let fired = 0;
    for (let i = 0; i < days; i++) if (rng.chance(0.008)) fired++;
    expect(fired / days).toBeGreaterThan(0.0072);
    expect(fired / days).toBeLessThan(0.0088);

    const edge = rngFor(SEED, 9, "edge");
    expect(take(1000, () => Number(edge.chance(0))).every((value) => value === 0)).toBe(true);
    expect(take(1000, () => Number(edge.chance(1))).every((value) => value === 1)).toBe(true);
  });

  it("chance consumes exactly one number, so the stream stays aligned", () => {
    const a = rngFor(SEED, 5, "aligned");
    const b = rngFor(SEED, 5, "aligned");
    a.chance(0);
    a.chance(1);
    a.chance(0.3);
    b.next();
    b.next();
    b.next();
    expect(a.next()).toBe(b.next());
  });

  it("rejects seeds, years and step names it cannot key on", () => {
    expect(() => rngFor(1.5, 1, "x")).toThrowError(RangeError);
    expect(() => rngFor(1, 1.5, "x")).toThrowError(RangeError);
    expect(() => rngFor(1, 1, "")).toThrowError(RangeError);
  });

  it("stays the same across releases", () => {
    // A change here means old years can no longer be replayed. Do not update
    // these numbers to make the test pass; restore the generator instead.
    const rng = rngFor(42, 1, "cataclysm");
    expect(take(3, rng.next).map((value) => value.toFixed(12))).toMatchInlineSnapshot(`
      [
        "0.210664312355",
        "0.277758574346",
        "0.854756955523",
      ]
    `);
  });
});
