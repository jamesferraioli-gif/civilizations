import { describe, expect, it } from "vitest";
import { JOB_TOOLS, TOOLS, limbs } from "./limbs";
import { ACTIVITIES, type Activity, type Grounds, pose } from "./motion";

const grounds: Grounds = { homeRadius: 26, buildSite: [10, -8] };
const home: [number, number] = [6, 4];

/** A whole day for one person, a pose every half second. */
function day(activity: Activity, seed = 1234) {
  return Array.from({ length: 200 }, (_, i) => {
    const p = pose(activity, seed, home, 0.3, grounds, i * 0.5);
    return { pose: p, limbs: limbs(activity, p, seed) };
  });
}

describe("what people carry", () => {
  it("is always the tools of their job, whatever they are doing", () => {
    for (const activity of ACTIVITIES) {
      for (const moment of day(activity)) {
        for (const tool of JOB_TOOLS[activity]) {
          expect(moment.limbs.tools, `${activity} ${moment.pose.doing}`).toContain(tool);
        }
        for (const tool of moment.limbs.tools) expect(TOOLS).toContain(tool);
      }
    }
  });

  it("brings the harvest home, and a plank to the site", () => {
    const work = day("work");
    expect(work.some((m) => m.pose.trip === "back" && m.limbs.tools.includes("basket"))).toBe(true);
    expect(work.some((m) => m.pose.trip === "out" && m.limbs.tools.includes("basket"))).toBe(false);
    const build = day("build");
    expect(build.some((m) => m.pose.trip === "out" && m.limbs.tools.includes("plank"))).toBe(true);
    expect(build.some((m) => m.pose.trip === "at" && m.limbs.tools.includes("plank"))).toBe(false);
  });

  it("gives someone new nothing to carry", () => {
    expect(day("idle").every((m) => m.limbs.tools.length === 0)).toBe(true);
  });
});

describe("how people move", () => {
  it("swing their legs in turn when walking", () => {
    const walking = day("work").filter((m) => m.pose.doing === "walking");
    expect(walking.length).toBeGreaterThan(5);
    for (const { limbs: l } of walking) expect(l.legL.swing).toBeCloseTo(-l.legR.swing);
    expect(walking.some((m) => Math.abs(m.limbs.legL.swing) > 0.3)).toBe(true);
  });

  it("dig: the arms rise and fall with the hoe", () => {
    const digging = day("work").filter((m) => m.pose.doing === "work");
    const arms = digging.map((m) => m.limbs.armR.swing);
    expect(Math.max(...arms) - Math.min(...arms)).toBeGreaterThan(1);
  });

  it("hammer: the right arm strikes, the left holds still", () => {
    const building = day("build").filter((m) => m.pose.doing === "build");
    const right = building.map((m) => m.limbs.armR.swing);
    const left = building.map((m) => m.limbs.armL.swing);
    expect(Math.max(...right) - Math.min(...right)).toBeGreaterThan(1);
    expect(Math.max(...left) - Math.min(...left)).toBe(0);
  });

  it("sit by the fire to rest and cross-legged to learn", () => {
    const rest = day("rest").find((m) => m.pose.doing === "rest")!;
    expect(rest.limbs.seated).toBe(true);
    expect(rest.limbs.legL.swing).toBeLessThan(-1.2);
    const learn = day("learn").find((m) => m.pose.doing === "learn")!;
    expect(learn.limbs.seated).toBe(true);
    expect(Math.abs(learn.limbs.legL.spread)).toBeGreaterThan(0.4);
  });

  it("put a hand up to ask a question, now and then", () => {
    const learning = day("learn").filter((m) => m.pose.doing === "learn");
    expect(learning.some((m) => m.limbs.armR.swing < -2.5)).toBe(true);
    expect(learning.some((m) => m.limbs.armR.swing > -0.5)).toBe(true);
  });

  it("stand when walking, so nobody slides along sitting down", () => {
    for (const activity of ACTIVITIES) {
      for (const m of day(activity))
        if (m.pose.doing === "walking") expect(m.limbs.seated).toBe(false);
    }
  });

  it("give the same posture for the same moment, every time", () => {
    const a = day("build", 77);
    const b = day("build", 77);
    expect(a).toEqual(b);
  });
});
