import { describe, expect, it } from "vitest";
import { explainYear } from "./explain";

describe("why a year went as it did", () => {
  it("explains a famine: what was missing, who starved, no children, the die-off, the fall in stability", () => {
    const reasons = explainYear({
      deathsByCause: { starvation: 25, attrition: 12, sickness: 2 },
      tally: {
        food: { produced: 25, consumed: 100, exploreCost: 0, shortfall: 75, reserve: 0 },
        stability: {
          before: 80,
          after: 42,
          changes: { hunger: -30, missedTurns: -8, crowding: 0, surplus: 0, recovery: 0 },
        },
      },
      births: { heldBack: "famine" },
      starvation: { deaths: 25 },
      attrition: { fired: ["food_shortage_or_surplus", "low_stability"] },
    });
    expect(reasons).toEqual([
      "Food ran out. 25 was grown and 100 was needed, and the store was emptied: 75% of what was needed was missing.",
      "25 people starved because the food ran out.",
      "No children were born. Nobody is born into a famine.",
      "A die-off brought on by food and unrest took 12 people.",
      "2 people died of sickness after missing turns.",
      "Stability fell from 80 to 42: hunger -30 and missed turns -8.",
    ]);
  });

  it("explains a good year in two lines", () => {
    expect(
      explainYear({
        tally: {
          food: { produced: 130, consumed: 100, exploreCost: 5, shortfall: 0, reserve: 160 },
          stability: { before: 90, after: 95, changes: { recovery: 5 } },
        },
        births: { heldBack: null },
      }),
    ).toEqual([
      "Enough food was grown: 130 against 105 eaten. 160 is in store.",
      "Stability recovered from 90 to 95 in a calm year.",
    ]);
  });

  it("says the store made up a gap, and that unrest slowed births", () => {
    const reasons = explainYear({
      tally: { food: { produced: 80, consumed: 100, shortfall: 0, reserve: 40 } },
      births: { heldBack: "unrest" },
    });
    expect(reasons).toEqual([
      "Less food was grown than eaten (80 against 100). The store made up the difference, and 40 is left.",
      "Fewer children were born, because stability was low.",
    ]);
  });

  it("says nothing it cannot back up: an old or empty summary gives no reasons", () => {
    expect(explainYear({})).toEqual([]);
    expect(explainYear(null)).toEqual([]);
  });

  it("never names a person, a chance or a date", () => {
    const text = explainYear({
      deathsByCause: { attrition: 1 },
      tally: { food: { produced: 0, consumed: 10, shortfall: 10, reserve: 0 } },
      attrition: { fired: ["density"] },
    }).join(" ");
    expect(text).not.toMatch(/chance|probab|year \d|lineage/i);
  });
});
