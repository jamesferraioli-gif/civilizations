import { describe, expect, it } from "vitest";
import {
  isBlockedLineageName,
  lineageNameProblems,
  lineageNameSchema,
  normaliseLineageName,
  LINEAGE_NAME_MESSAGES,
} from "./lineage-name";

describe("lineage name rules", () => {
  it("tidies spaces and curly apostrophes", () => {
    expect(normaliseLineageName("  Oak   wood  ")).toBe("Oak wood");
    expect(normaliseLineageName("O’Neill")).toBe("O'Neill");
  });

  it("accepts letters, digits, spaces, apostrophes and hyphens from 3 to 24 characters", () => {
    for (const name of ["Ash", "Oak-wood", "O'Neill 2nd", "a".repeat(24), "  Ash  "]) {
      expect(lineageNameProblems(name)).toEqual([]);
    }
  });

  it("names the rule that failed", () => {
    expect(lineageNameProblems("Al")).toEqual(["too_short"]);
    expect(lineageNameProblems("  A   ")).toEqual(["too_short"]);
    expect(lineageNameProblems("a".repeat(25))).toEqual(["too_long"]);
    expect(lineageNameProblems("Ash!")).toEqual(["invalid_characters"]);
    expect(lineageNameProblems("Ash_wood")).toEqual(["invalid_characters"]);
    expect(lineageNameProblems("Åsh")).toEqual(["invalid_characters"]);
    expect(lineageNameProblems("Аsh")).toEqual(["invalid_characters"]); // Cyrillic A
    expect(lineageNameProblems("12345")).toEqual(["needs_letter"]);
    expect(lineageNameProblems("---")).toEqual(["needs_letter"]);
  });

  it("counts length after tidying, so padding cannot stretch a name", () => {
    expect(lineageNameProblems(` ${"a".repeat(24)} `)).toEqual([]);
    expect(lineageNameProblems("a    b")).toEqual([]);
    expect(normaliseLineageName("a    b")).toBe("a b");
  });

  it("blocks whole names and whole words, whatever the case, but not parts of words", () => {
    const blocked = ["admin", "the founder"];
    expect(isBlockedLineageName("Admin", blocked)).toBe(true);
    expect(isBlockedLineageName("Real ADMIN", blocked)).toBe(true);
    expect(isBlockedLineageName("admin-team", blocked)).toBe(true);
    expect(isBlockedLineageName("The  Founder", blocked)).toBe(true);
    expect(isBlockedLineageName("Badminton", blocked)).toBe(false);
    expect(lineageNameProblems("Admin", blocked)).toEqual(["blocked"]);
  });

  it("as a schema, returns the tidied name or the failed rule", () => {
    const schema = lineageNameSchema(["admin"]);
    expect(schema.parse("  Oak   wood ")).toBe("Oak wood");
    const failed = schema.safeParse("x");
    expect(failed.success).toBe(false);
    expect(failed.error!.issues[0]).toMatchObject({
      message: "Use at least 3 characters.",
      params: { rule: "too_short" },
    });
    expect(schema.safeParse(42).success).toBe(false);
  });

  describe("the family-safe filter", () => {
    const refused = (name: string) => lineageNameProblems(name).includes("offensive");

    it("refuses strong words wherever they sit, however they are dressed up", () => {
      for (const name of [
        "Shit",
        "HolyShit",
        "The Shitlords",
        "sh1t",
        "s h i t",
        "s-h-i-t",
        "Shiiiit",
        "Fuuuck You",
        "House B1tch",
        "Nazi Party",
        "xXPornXx",
      ]) {
        expect(refused(name), name).toBe(true);
      }
    });

    it("refuses shorter words only as words of their own", () => {
      for (const name of ["Big Ass", "A55 Clan", "Sex", "Tits McGee", "The Pedo"]) {
        expect(refused(name), name).toBe(true);
      }
    });

    it("leaves innocent names alone", () => {
      for (const name of [
        "Cassidy",
        "Hancock",
        "Dickens",
        "Dickinson",
        "Essex",
        "Sussex",
        "Therapist",
        "Torpedo",
        "Spice Traders",
        "Titsworth",
        "Kyson",
        "Assisi",
        "Bassett",
        "Cockburn",
        "Shiitake",
        "Hello World",
        "Grape Growers",
        "Bob",
        "Kill Bill",
        "Team 5",
        "Oakwood",
        "House Marlowe",
        "O'Brien-Smith",
        "Buttercup",
        "Skyscraper",
        "Analyst",
        "Peacock",
      ]) {
        expect(lineageNameProblems(name), name).toEqual([]);
      }
    });

    it("says so in words fit for the naming page", () => {
      expect(LINEAGE_NAME_MESSAGES.offensive).toMatch(/all ages/);
    });
  });
});
