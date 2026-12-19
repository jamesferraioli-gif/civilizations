import { describe, expect, it } from "vitest";
import { from2D } from "./old-2d";

describe("old 2D addresses", () => {
  it("lead to the same world", () => {
    expect(from2D("/world", {})).toBe("/world");
    expect(from2D("/worlds/3", {})).toBe("/worlds/3");
  });

  it("keep the year, the lineage and the open window, and drop the rest", () => {
    expect(from2D("/world", { year: "50", lineage: "12", view: "3d" })).toBe(
      "/world?year=50&lineage=12",
    );
    expect(from2D("/world", { panel: "dashboard", year: ["1", "2"] })).toBe(
      "/world?panel=dashboard",
    );
  });
});
