import { describe, expect, it } from "vitest";
import {
  addForesight,
  foresightFor,
  gradePrediction,
  placesFor,
  queueOrder,
  windowEnd,
} from "./predictions";
import { RULESET_DEFAULTS } from "./ruleset-defaults";

const ruleset = RULESET_DEFAULTS;
const quiet = (year: number) => ({ year, dieOff: false, eraAdvanced: false });

describe("grading a guess about the year", () => {
  it("is settled by that year, right when the answer matches what happened", () => {
    const yes = { year: 12, kind: "die_off_this_year", answer: true } as const;
    const no = { ...yes, answer: false };
    expect(gradePrediction(yes, { year: 12, dieOff: true, eraAdvanced: false }, ruleset)).toEqual({
      correct: true,
    });
    expect(gradePrediction(yes, quiet(12), ruleset)).toEqual({ correct: false });
    expect(gradePrediction(no, quiet(12), ruleset)).toEqual({ correct: true });
  });

  it("cannot be told by an earlier year", () => {
    const guess = { year: 12, kind: "die_off_this_year", answer: true } as const;
    expect(gradePrediction(guess, { year: 11, dieOff: true, eraAdvanced: false }, ruleset)).toBe(
      null,
    );
  });
});

describe("grading a guess about the years ahead", () => {
  const yes = { year: 12, kind: "era_advance_within_10", answer: true } as const;
  const no = { ...yes, answer: false };

  it("covers ten years, counting the year it was made", () => {
    expect(windowEnd(yes, ruleset)).toBe(21);
    expect(windowEnd({ ...yes, kind: "die_off_this_year" }, ruleset)).toBe(12);
  });

  it("stays open while nothing has happened and the window has not closed", () => {
    for (let year = 12; year <= 20; year++) {
      expect(gradePrediction(yes, quiet(year), ruleset)).toBe(null);
      expect(gradePrediction(no, quiet(year), ruleset)).toBe(null);
    }
  });

  it("is settled the moment the era advances", () => {
    const advanced = { year: 15, dieOff: false, eraAdvanced: true };
    expect(gradePrediction(yes, advanced, ruleset)).toEqual({ correct: true });
    expect(gradePrediction(no, advanced, ruleset)).toEqual({ correct: false });
  });

  it("is settled when the last year passes without an advance", () => {
    expect(gradePrediction(yes, quiet(21), ruleset)).toEqual({ correct: false });
    expect(gradePrediction(no, quiet(21), ruleset)).toEqual({ correct: true });
    // An advance in the last year still counts; one after it does not.
    expect(gradePrediction(yes, { year: 21, dieOff: false, eraAdvanced: true }, ruleset)).toEqual({
      correct: true,
    });
    expect(gradePrediction(yes, { year: 22, dieOff: false, eraAdvanced: true }, ruleset)).toEqual({
      correct: false,
    });
  });
});

describe("foresight", () => {
  const { perYearPrediction, perTenYearPrediction, capPerLife } = ruleset.foresight;

  it("is a share of the line, worth more for the longer guess", () => {
    expect(foresightFor("die_off_this_year", ruleset)).toBe(perYearPrediction);
    expect(foresightFor("era_advance_within_10", ruleset)).toBe(perTenYearPrediction);
    for (const share of [perYearPrediction, perTenYearPrediction, capPerLife]) {
      expect(share).toBeGreaterThan(0);
      expect(share).toBeLessThanOrEqual(1);
    }
  });

  it("never passes the most of the line one wait can earn", () => {
    expect(addForesight(0, perTenYearPrediction, ruleset)).toBeCloseTo(perTenYearPrediction);
    expect(addForesight(capPerLife - perYearPrediction, perTenYearPrediction, ruleset)).toBe(
      capPerLife,
    );
    expect(addForesight(capPerLife, perYearPrediction, ruleset)).toBe(capPerLife);
  });

  it("is worth the same share of a long line as of a short one", () => {
    // A twentieth of the line, wherever the line stands.
    expect(placesFor(0.05, 20)).toBe(1);
    expect(placesFor(0.05, 600)).toBe(30);
    expect(placesFor(0.05, 60_000)).toBe(3000);
  });

  it("is worth at least one place while any is held, and nothing while none is", () => {
    // A hundredth of ten people rounds to nothing, but a right guess still shows.
    expect(placesFor(0.01, 10)).toBe(1);
    expect(placesFor(0.4, 1)).toBe(1);
    expect(placesFor(0, 500)).toBe(0);
    expect(placesFor(0.05, 0)).toBe(0);
  });
});

describe("the order of the line", () => {
  const line = (...foresight: number[]) =>
    foresight.map((value, index) => ({ name: String.fromCharCode(97 + index), foresight: value }));
  const names = (entries: { name: string }[]) => entries.map((entry) => entry.name).join("");
  /** A line of `length`, with one holder of `share` standing last. */
  const lastHolds = (length: number, share: number) =>
    queueOrder([
      ...Array.from({ length: length - 1 }, () => ({ foresight: 0, last: false })),
      { foresight: share, last: true },
    ]).findIndex((entry) => entry.last);

  it("is exactly first in, first out when nobody holds foresight", () => {
    expect(names(queueOrder(line(0, 0, 0, 0, 0)))).toBe("abcde");
  });

  it("moves a holder up by that share of the line", () => {
    // A fifth of a line of five is one place; three fifths is three.
    expect(names(queueOrder(line(0, 0, 0, 0, 0.2)))).toBe("abced");
    expect(names(queueOrder(line(0, 0, 0, 0, 0.6)))).toBe("aebcd");
  });

  it("is worth the same proportion of a short line and a long one", () => {
    // A tenth of the line, from the back, in lines of 10, 100 and 1000.
    expect(lastHolds(10, 0.1)).toBe(8);
    expect(lastHolds(100, 0.1)).toBe(89);
    expect(lastHolds(1000, 0.1)).toBe(899);
  });

  it("stops at the front of the line", () => {
    expect(names(queueOrder(line(0, 0, 1)))).toBe("cab");
    expect(lastHolds(50, 1)).toBe(0);
  });

  it("keeps joining order between two holders who land on the same place", () => {
    expect(names(queueOrder(line(0, 0, 0.25, 0.5)))).toBe("acdb");
  });
});
