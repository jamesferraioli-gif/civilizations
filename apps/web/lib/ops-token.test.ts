import { describe, expect, it } from "vitest";
import { opsTokenMatches } from "./ops-token";

describe("the ops token check", () => {
  it("matches only the exact token", () => {
    expect(opsTokenMatches("a-long-token-value-here", "a-long-token-value-here")).toBe(true);
    expect(opsTokenMatches("a-long-token-value-here", "a-long-token-value-herX")).toBe(false);
    expect(opsTokenMatches("a-long-token-value-here", "short")).toBe(false);
    expect(opsTokenMatches("a-long-token-value-here", null)).toBe(false);
  });

  it("never matches when no token is set", () => {
    expect(opsTokenMatches(null, "")).toBe(false);
    expect(opsTokenMatches(null, "anything")).toBe(false);
  });
});
