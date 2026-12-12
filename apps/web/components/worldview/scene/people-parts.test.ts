import { BoxGeometry, Group, Mesh } from "three";
import { describe, expect, it } from "vitest";
import { shadowMapSize } from "../quality";
import { partsOf } from "./people-layers";

describe("figure parts", () => {
  it("reads the body, and arms and legs at their joints", () => {
    const model = new Group();
    for (const [name, x, y] of [
      ["body", 0, 0],
      ["arm_l", -0.33, 0.86],
      ["arm_r", 0.33, 0.86],
      ["leg_l", -0.13, 0.42],
      ["leg_r", 0.13, 0.42],
    ] as const) {
      const node = new Group();
      node.name = name;
      node.position.set(x, y, 0);
      node.add(new Mesh(new BoxGeometry()));
      model.add(node);
    }
    const parts = partsOf(model)!;
    expect(parts.pivot.arm_r.toArray()).toEqual([0.33, 0.86, 0]);
    expect(parts.geometry.leg_l.attributes.position).toBeTruthy();
  });

  it("still draws a figure in one piece, so people never vanish because of older art", () => {
    const model = new Group();
    const whole = new Mesh(new BoxGeometry());
    whole.name = "figure";
    model.add(whole);
    const parts = partsOf(model)!;
    expect(parts.geometry.body).toBe(whole.geometry);
    expect(parts.geometry.arm_l.attributes.position).toBeUndefined();
  });
});

describe("shadows on phones", () => {
  it("are never larger than Medium's on a touch screen, and unchanged elsewhere", () => {
    expect(shadowMapSize("high", true)).toBe(1024);
    expect(shadowMapSize("high", false)).toBe(2048);
    expect(shadowMapSize("medium", true)).toBe(1024);
    expect(shadowMapSize("low", true)).toBe(0);
  });
});
