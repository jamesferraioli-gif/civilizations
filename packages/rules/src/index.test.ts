import { describe, expect, it } from "vitest";
import { RULES_VERSION } from "./index";

describe("rules package", () => {
  it("exports a semantic version", () => {
    expect(RULES_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
