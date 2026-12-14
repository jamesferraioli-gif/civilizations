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
          food: { produced: 130, consumed: 100, effortCost: 5, shortfall: 0, reserve: 160 },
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

  it("explains a gentle change of political structure, and that nobody died of it", () => {
    const reasons = explainYear({
      politics: {
        structure: { name: "Chiefdom" },
        strain: { level: "none", cause: null },
        change: {
          kind: "drift",
          from: { name: "Tribal council" },
          to: { name: "Chiefdom" },
          cause: { scale: "power", side: 1 },
        },
      },
    });
    expect(reasons).toEqual([
      "The political structure changed without a break: Tribal council gave way to Chiefdom. Nobody died of it. Power had gathered in very few hands.",
    ]);
  });

  it("explains a break: what replaced what, how it ended, and what made it worse or eased it", () => {
    const reasons = explainYear({
      deathsByCause: { civil_war: 31 },
      politics: {
        structure: { name: "Republic" },
        change: {
          kind: "snap",
          from: { name: "Monarchy" },
          to: { name: "Republic" },
          outcome: "civil_war",
          deaths: 31,
          worsenedBy: ["hunger", "instability"],
          easedBy: ["turnout"],
          cause: { scale: "rule", side: -1 },
        },
      },
    });
    expect(reasons).toEqual([
      "The political structure broke: Monarchy was replaced by Republic. Civil war followed, and 31 people died. So little was enforced that little could be finished.",
      "It was made worse by hunger and low stability.",
      "It was eased by high turnout.",
    ]);
  });

  it("says a peaceful handover killed nobody, and gives no list of what made it worse", () => {
    const reasons = explainYear({
      politics: {
        change: {
          kind: "snap",
          from: { name: "Chiefdom" },
          to: { name: "Monarchy" },
          outcome: "peaceful",
          deaths: 0,
          worsenedBy: ["timing"],
          easedBy: [],
          cause: null,
        },
      },
    });
    expect(reasons).toEqual([
      "The political structure broke: Chiefdom was replaced by Monarchy. It was a peaceful handover, and nobody died of it. The age had left that way of ruling behind.",
    ]);
  });

  it("mentions heavy strain, and says nothing of politics in a year without any", () => {
    expect(
      explainYear({
        politics: {
          structure: { name: "Free market" },
          strain: { level: "high", cause: { scale: "economy", side: -1 } },
          change: null,
        },
      }),
    ).toEqual(["The Free market is under heavy strain. Almost nothing is held in common."]);
    expect(
      explainYear({
        politics: {
          structure: { name: "Republic" },
          strain: { level: "elevated", cause: { scale: "power", side: 1 } },
          change: null,
        },
      }),
    ).toEqual([]);
  });

  it("uses the same words for both ends of a scale: what is the case, no praise or blame", () => {
    const ends = [1, -1].flatMap((side) =>
      ["power", "economy", "rule"].map(
        (scale) =>
          explainYear({
            politics: {
              structure: { name: "Republic" },
              strain: { level: "high", cause: { scale, side } },
              change: null,
            },
          })[0]!,
      ),
    );
    expect(new Set(ends).size).toBe(6);
    for (const line of ends) {
      expect(line).not.toMatch(/\b(good|bad|greed|tyrann|oppress|fair|unfair|corrupt|deserv)/i);
    }
  });

  it("counts the food explorers, learners and builders used as needed, under either name", () => {
    const short = (food: Record<string, number>) =>
      explainYear({
        tally: { food: { produced: 90, consumed: 100, shortfall: 20, reserve: 0, ...food } },
      })[0];
    // 100 eaten and 10 used in the effort: 110 was needed.
    expect(short({ effortCost: 10 })).toContain("90 was grown and 110 was needed");
    // A year resolved before learning and building cost food recorded it under the old name.
    expect(short({ exploreCost: 10 })).toContain("90 was grown and 110 was needed");
  });

  it("says when a new era begins, what its transition's die-off was, and when the civilization falls back", () => {
    const entered = explainYear({
      eraProgress: { advanced: { from: "Stone Age", to: "Agricultural", risk: "Famine" } },
    });
    expect(entered[0]).toBe(
      "The civilization left the Stone Age and entered the Agricultural era. Everyone produces more and more children are born while the change lasts. It will end in a die-off (famine), in a year nobody can know.",
    );
    // No date, countdown or chance.
    expect(entered.join(" ")).not.toMatch(/[0-9]|chance/);

    const resolved = explainYear({
      deathsByCause: { attrition: 31 },
      attrition: { fired: ["era_transition"], transition: "Famine. Nearly everyone farms" },
    });
    expect(resolved).toContain("A die-off brought on by a new age took 31 people.");
    expect(resolved).toContain("The new era's transition is over. Famine. Nearly everyone farms.");

    expect(explainYear({ upkeep: { yearsBelowFloor: 3, yearsToFall: 5, fell: null } })).toEqual([
      "The civilization is below what its era needs to keep going, for 3 of the 5 years it takes to fall back an era.",
    ]);
    expect(explainYear({ upkeep: { yearsBelowFloor: 0, yearsToFall: 5, fell: null } })).toEqual([]);
    expect(
      explainYear({
        upkeep: {
          yearsBelowFloor: 0,
          yearsToFall: 5,
          fell: { from: "Classical", to: "Iron Age", knowledgeLost: 7 },
        },
      }),
    ).toEqual([
      "The civilization could not keep up the Classical era and fell back to the Iron Age. Nobody lost a skill, but skills from the lost era do nothing until it is regained. 7 knowledge was lost with it.",
    ]);
  });

  it("says when a civilization collapses, with how few were left against what it needed", () => {
    expect(
      explainYear({ collapse: { collapsed: true, line: 150, living: 96, recentPeak: 300 } }),
    ).toEqual([
      "The civilization collapsed. Only 96 people were left, where it had been 300 within memory and needed 150 to keep going. Nobody survived. Everyone begins again in the Stone Age of a new world.",
    ]);
    expect(
      explainYear({ collapse: { collapsed: false, line: 150, living: 200, recentPeak: 300 } }),
    ).toEqual([]);
  });
});
