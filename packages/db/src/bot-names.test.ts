import { lineageNameProblems } from "@civ/config";
import { rngFor } from "@civ/rules";
import { describe, expect, it } from "vitest";
import { botNames } from "./bot-names";

describe("names for computer-run lineages", () => {
  const names = botNames(rngFor(42, 1, "bot-names"), 10_000, new Set());

  it("makes ten thousand, every one different, ignoring upper and lower case", () => {
    expect(names).toHaveLength(10_000);
    expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(10_000);
  });

  it("keeps every name to the rules a player's name must follow", () => {
    for (const name of names) expect(lineageNameProblems(name), name).toEqual([]);
  });

  it("never takes a name that is already in use", () => {
    const taken = new Set(["oakwood", "house marlowe"]);
    const made = botNames(rngFor(42, 1, "bot-names"), 3000, taken);
    expect(made.map((name) => name.toLowerCase())).not.toContain("oakwood");
    expect(made.map((name) => name.toLowerCase())).not.toContain("house marlowe");
  });

  it("gives nothing away: no name says what it is", () => {
    for (const name of names) {
      expect(name, name).not.toMatch(/\b(bot|npc|cpu|ai|robot|computer|auto|test|fake)\b/i);
    }
  });

  it("mixes the kinds of name people choose, and numbers few of them", () => {
    const spaced = names.filter((name) => name.includes(" ")).length;
    const numbered = names.slice(0, 1000).filter((name) => /\d/.test(name)).length;
    expect(spaced).toBeGreaterThan(800);
    expect(spaced).toBeLessThan(7000);
    expect(numbered).toBeLessThan(150);
  });

  it("makes the same names from the same seed, and different ones from another", () => {
    const again = botNames(rngFor(42, 1, "bot-names"), 50, new Set());
    const other = botNames(rngFor(43, 1, "bot-names"), 50, new Set());
    expect(again).toEqual(names.slice(0, 50));
    expect(other).not.toEqual(again);
  });
});
