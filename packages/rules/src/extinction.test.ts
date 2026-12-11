import { describe, expect, it } from "vitest";
import { buildFinalRecord, checkExtinction } from "./index";
import { crowd, person, world } from "./test-support";

describe("extinction", () => {
  it("is true only when there were people and every one of them is dead", () => {
    const allDead = crowd(5, () => ({ alive: false, causeOfDeath: "plague" }));
    expect(checkExtinction(world(allDead))).toBe(true);
    expect(checkExtinction(world([...allDead, person(9)]))).toBe(false);
    expect(checkExtinction(world(crowd(3)))).toBe(false);
  });

  it("does not count people in the queue as population", () => {
    const state = {
      ...world(crowd(2, () => ({ alive: false }))),
      queue: [{ lineageId: 50 }, { lineageId: 51 }],
    };
    expect(checkExtinction(state)).toBe(true);
  });

  it("does not call a new world that nobody has been born into extinct", () => {
    expect(checkExtinction({ ...world([]), queue: [{ lineageId: 1 }] })).toBe(false);
  });

  it("has no rule for small populations: one person or five thousand, the test is the same", () => {
    expect(checkExtinction(world([person(1, { alive: false })]))).toBe(true);
    const many = crowd(5000, () => ({ alive: false }));
    expect(checkExtinction(world(many))).toBe(true);
    many[4999] = { ...many[4999]!, alive: true };
    expect(checkExtinction(world(many))).toBe(false);
  });

  it("builds the final record: years lasted, furthest era, and what finished it", () => {
    expect(
      buildFinalRecord({
        year: 212,
        furthestEra: 4,
        deathsByCause: { sickness: 3, meteor_impact: 41, famine: 12 },
        lastPopulation: 56,
        knowledge: 310,
      }),
    ).toEqual({
      years_lasted: 212,
      furthest_era: 4,
      cause: "meteor_impact",
      last_population: 56,
      knowledge: 310,
    });
  });

  it("names sickness when neglect took the last of them, and settles a tie the same way every time", () => {
    const record = (deathsByCause: Record<string, number>) =>
      buildFinalRecord({ year: 9, furthestEra: 1, deathsByCause, lastPopulation: 2, knowledge: 0 });
    expect(record({ sickness: 1 }).cause).toBe("sickness");
    expect(record({ sickness: 1, famine: 1 }).cause).toBe("famine");
    expect(record({ famine: 1, sickness: 1 }).cause).toBe("famine");
    expect(record({}).cause).toBe("unknown");
  });
});
