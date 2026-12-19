import { describe, expect, it } from "vitest";
import { addForesight, foresightFor, gradePrediction, queueOrder, windowEnd } from "./predictions";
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
  it("is worth more for the longer guess, by the ruleset's figures", () => {
    expect(foresightFor("die_off_this_year", ruleset)).toBe(ruleset.foresight.perYearPrediction);
    expect(foresightFor("era_advance_within_10", ruleset)).toBe(
      ruleset.foresight.perTenYearPrediction,
    );
  });

  it("never passes the most one wait can earn", () => {
    const cap = ruleset.foresight.capPerLife;
    expect(addForesight(0, 3, ruleset)).toBe(3);
    expect(addForesight(cap - 1, 3, ruleset)).toBe(cap);
    expect(addForesight(cap, 1, ruleset)).toBe(cap);
  });
});

describe("the order of the line", () => {
  const line = (...foresight: number[]) =>
    foresight.map((value, index) => ({ name: String.fromCharCode(97 + index), foresight: value }));
  const names = (entries: { name: string }[]) => entries.map((entry) => entry.name).join("");

  it("is exactly first in, first out when nobody holds foresight", () => {
    expect(names(queueOrder(line(0, 0, 0, 0, 0)))).toBe("abcde");
  });

  it("moves a holder past one person for each place of foresight", () => {
    expect(names(queueOrder(line(0, 0, 0, 0, 3)))).toBe("aebcd");
    expect(names(queueOrder(line(0, 0, 0, 1, 0)))).toBe("abdce");
  });

  it("stops at the front of the line", () => {
    expect(names(queueOrder(line(0, 0, 9)))).toBe("cab");
  });

  it("keeps joining order between two holders who land on the same place", () => {
    expect(names(queueOrder(line(0, 0, 1, 2)))).toBe("acdb");
  });
});
