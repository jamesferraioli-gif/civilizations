import { describe, expect, it } from "vitest";
import { actionAvailability } from "./availability";

const base = { worldYear: 10, bornYear: 1, childhoodYears: 3, otherRegionCount: 1 };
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

  it("locks Learn until the character is three years old, and nothing else", () => {
    for (const age of [0, 1, 2]) {
      const entries = actionAvailability({ ...base, worldYear: 20 + age, bornYear: 20 });
      expect(entries.filter((entry) => !entry.enabled)).toEqual([
        {
          action_type: "learn",
          label: "Learn",
          enabled: false,
          reason: "Newborns cannot learn for 3 years",
        },
      ]);
    }
    expect(find({ ...base, worldYear: 23, bornYear: 20 }, "learn").enabled).toBe(true);
  });

  it("takes the length of the lock from the ruleset", () => {
    const input = { ...base, worldYear: 5, bornYear: 1 };
    expect(find({ ...input, childhoodYears: 5 }, "learn").reason).toBe(
      "Newborns cannot learn for 5 years",
    );
    expect(find({ ...input, childhoodYears: 1 }, "learn").enabled).toBe(true);
    expect(find({ ...input, worldYear: 1, childhoodYears: 1 }, "learn").reason).toBe(
      "Newborns cannot learn for 1 year",
    );
  });

  it("disables Migrate while there is only one region", () => {
    const migrate = find({ ...base, otherRegionCount: 0 }, "migrate");
    expect(migrate.enabled).toBe(false);
    expect(migrate.reason).toMatch(/nowhere to migrate/);
    expect(find({ ...base, otherRegionCount: 2 }, "migrate").enabled).toBe(true);
  });
});
