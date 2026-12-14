import { describe, expect, it } from "vitest";
import { actionAvailability } from "./availability";

const fed = (gathered: number, extraUsed = 0) => ({ gathered, extraUsed, eaten: 1 });
const base = {
  worldYear: 10,
  learnFromYear: 4,
  childhoodYears: 3,
  otherRegionCount: 1,
  era: 2,
  food: {
    work: fed(2),
    explore: fed(0, 0.5),
    build: fed(0, 0.5),
    rest: fed(0.25),
    learn: fed(0, 0.5),
    migrate: fed(0),
  },
};
const find = (input: typeof base, action: string) =>
  actionAvailability(input).find((entry) => entry.action_type === action)!;

describe("action availability", () => {
  it("always lists the six base actions, in order", () => {
    expect(actionAvailability(base).map((entry) => entry.label)).toEqual([
      "Work",
      "Explore",
      "Build",
      "Rest",
      "Learn",
      "Migrate",
    ]);
    expect(actionAvailability(base).every((entry) => entry.enabled && entry.reason === null)).toBe(
      true,
    );
  });

  it("locks Learn until the learn-from year, and nothing else", () => {
    // Born in year 20, so learning opens in year 23.
    for (const worldYear of [20, 21, 22]) {
      const entries = actionAvailability({ ...base, worldYear, learnFromYear: 23 });
      expect(entries.filter((entry) => !entry.enabled)).toMatchObject([
        {
          action_type: "learn",
          label: "Learn",
          enabled: false,
          reason: "Newborns cannot learn for 3 years",
        },
      ]);
    }
    expect(find({ ...base, worldYear: 23, learnFromYear: 23 }, "learn").enabled).toBe(true);
  });

  it("takes the length of the lock in the message from the ruleset", () => {
    const input = { ...base, worldYear: 5, learnFromYear: 9 };
    expect(find({ ...input, childhoodYears: 5 }, "learn").reason).toBe(
      "Newborns cannot learn for 5 years",
    );
    expect(find({ ...input, childhoodYears: 1 }, "learn").reason).toBe(
      "Newborns cannot learn for 1 year",
    );
  });

  it("describes every action in words, with no numbers about anyone", () => {
    for (const entry of actionAvailability(base)) {
      expect(entry.effect.length).toBeGreaterThan(10);
      expect(entry.risk_note.length).toBeGreaterThan(5);
      expect(`${entry.effect} ${entry.risk_note}`).not.toMatch(/[0-9]/);
    }
  });

  it("says what each action does to the food store, in whole numbers", () => {
    const note = (action: string) => find(base, action).food_note;
    expect(note("work")).toBe("Food: gathers enough for 2 people. A food skill gathers more.");
    expect(note("rest")).toBe("Food: gathers very little, less than you eat.");
    for (const action of ["explore", "build", "learn"]) {
      expect(note(action), action).toBe(
        "Food: gathers none, and uses extra on top of what you eat.",
      );
    }
    expect(note("migrate")).toBe("Food: gathers none.");
    for (const entry of actionAvailability(base)) expect(entry.food_note).not.toMatch(/\d\.\d/);
    // The numbers come from the ruleset, not the text.
    expect(find({ ...base, food: { ...base.food, work: fed(1) } }, "work").food_note).toBe(
      "Food: gathers enough for 1 person. A food skill gathers more.",
    );
  });

  it("disables Build in the Stone Age, and in no later era", () => {
    const build = find({ ...base, era: 1 }, "build");
    expect(build.enabled).toBe(false);
    expect(build.reason).toBe("Nothing can be built in the Stone Age");
    // Nothing else is locked by the era.
    expect(
      actionAvailability({ ...base, era: 1 })
        .filter((entry) => !entry.enabled)
        .map((entry) => entry.action_type),
    ).toEqual(["build"]);
    for (const era of [2, 3, 15])
      expect(find({ ...base, era }, "build").enabled, `era ${era}`).toBe(true);
  });

  it("disables Migrate while there is only one region", () => {
    const migrate = find({ ...base, otherRegionCount: 0 }, "migrate");
    expect(migrate.enabled).toBe(false);
    expect(migrate.reason).toMatch(/nowhere to migrate/);
    expect(find({ ...base, otherRegionCount: 2 }, "migrate").enabled).toBe(true);
  });
});
