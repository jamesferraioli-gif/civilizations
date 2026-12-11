import { describe, expect, it } from "vitest";
import {
  ACTIVITIES,
  type Activity,
  type Grounds,
  activityOf,
  destination,
  learningSpot,
  pose,
} from "./motion";

const grounds: Grounds = { homeRadius: 30, buildSite: null };
const home: [number, number] = [10, -6];
const SEED = 123_457;

/** Samples one figure's whole day, finely. */
function day(activity: Activity, seed = SEED, g = grounds) {
  return Array.from({ length: 2400 }, (_, i) => pose(activity, seed, home, 0.3, g, i * 0.05));
}

const distance = (a: { x: number; z: number }, b: [number, number]) =>
  Math.hypot(a.x - b[0], a.z - b[1]);

describe("what people do", () => {
  it("acts out last year's action, and potters about when there was none", () => {
    for (const action of ["work", "explore", "build", "rest", "learn", "migrate"]) {
      expect(activityOf(action)).toBe(action);
    }
    expect(activityOf(null)).toBe("idle");
    expect(activityOf("juggle")).toBe("idle");
  });

  it("gives the same pose for the same seed and moment, every time", () => {
    for (const activity of ACTIVITIES) {
      expect(pose(activity, SEED, home, 0.3, grounds, 17.5)).toEqual(
        pose(activity, SEED, home, 0.3, grounds, 17.5),
      );
    }
  });

  it("walks out, spends most of the day at it, and walks home", () => {
    for (const activity of ACTIVITIES) {
      const poses = day(activity);
      const target = destination(activity, SEED, home, grounds);
      const doing = poses.filter((p) => p.doing === activity);
      const walking = poses.filter((p) => p.doing === "walking");
      expect(doing.length, activity).toBeGreaterThan(walking.length);
      for (const p of doing) expect(distance(p, target), activity).toBeLessThan(0.001);
      expect(Math.min(...poses.map((p) => distance(p, home))), activity).toBeLessThan(1);
    }
  });

  it("never jumps: from one moment to the next a figure moves less than a stride", () => {
    for (const activity of ACTIVITIES) {
      const poses = day(activity);
      for (let i = 1; i < poses.length; i += 1) {
        const step = Math.hypot(poses[i]!.x - poses[i - 1]!.x, poses[i]!.z - poses[i - 1]!.z);
        // 0.05 s apart; the whole day wraps round to home, so the end meets the start.
        expect(step, `${activity} at ${i}`).toBeLessThan(1.2);
      }
    }
  });

  it("sends workers to the fields beyond the houses, and explorers to the edge of the land", () => {
    for (let seed = 1; seed < 200; seed += 7) {
      const field = destination("work", seed, home, grounds);
      expect(Math.hypot(...field)).toBeGreaterThan(grounds.homeRadius);
      const edge = destination("explore", seed, home, grounds);
      expect(Math.hypot(...edge)).toBeGreaterThan(70);
      expect(Math.hypot(...edge)).toBeLessThan(100);
    }
  });

  it("sends builders to the building site when the region has one", () => {
    const site: Grounds = { homeRadius: 30, buildSite: [0, 56] };
    for (let seed = 1; seed < 200; seed += 11) {
      expect(
        distance(
          {
            x: destination("build", seed, home, site)[0],
            z: destination("build", seed, home, site)[1],
          },
          [0, 56],
        ),
      ).toBeLessThan(9);
    }
  });

  it("sits resters round the fire and faces learners to the teacher", () => {
    const rest = day("rest").find((p) => p.doing === "rest")!;
    expect(rest.y).toBeLessThan(0);
    expect(rest.squash).toBeLessThan(1);
    expect(Math.hypot(rest.x, rest.z)).toBeLessThan(10);
    const learn = day("learn").find((p) => p.doing === "learn")!;
    const [cx, cz] = learningSpot(grounds);
    const toTeacher = Math.atan2(cx - learn.x, cz - learn.z);
    expect(
      Math.abs(Math.atan2(Math.sin(learn.turn - toTeacher), Math.cos(learn.turn - toTeacher))),
    ).toBeLessThan(0.01);
  });

  it("sends everyone who migrates down the same road", () => {
    const angles = [3, 19, 77, 151, 999].map((seed) => {
      const [x, z] = destination("migrate", seed, home, grounds);
      return Math.atan2(x, z);
    });
    expect(Math.max(...angles) - Math.min(...angles)).toBeLessThan(0.3);
  });

  it("keeps a crowd out of step: people with different seeds are at different points in their day", () => {
    const doing = [1, 2, 3, 4, 5, 6, 7, 8].map(
      (seed) => pose("work", seed * 1301, home, 0, grounds, 30).doing,
    );
    expect(new Set(doing).size).toBeGreaterThan(1);
  });

  it("stands still at home for people who ask for less motion", () => {
    for (const activity of ACTIVITIES) {
      const p = pose(activity, SEED, home, 0.3, grounds, 42, true);
      expect(p).toMatchObject({
        x: home[0],
        z: home[1],
        y: 0,
        turn: 0.3,
        lean: 0,
        rock: 0,
        squash: 1,
      });
    }
  });
});
