import { describe, expect, it } from "vitest";
import { parseRerunArgs } from "./rerun";

describe("the rerun command's arguments", () => {
  it("defaults to the active world's current year", () => {
    expect(parseRerunArgs([])).toEqual({ worldId: null, year: null });
  });

  it("takes a year of the active world", () => {
    expect(parseRerunArgs(["57"])).toEqual({ worldId: null, year: 57 });
  });

  it("takes a world id and a year", () => {
    expect(parseRerunArgs(["1", "57"])).toEqual({ worldId: 1, year: 57 });
  });

  it("refuses anything else", () => {
    for (const args of [["1", "2", "3"], ["one"], ["1", "2.5"], ["0", "3"], ["-1"], ["1e3"]]) {
      expect(parseRerunArgs(args)).toBeNull();
    }
  });
});
