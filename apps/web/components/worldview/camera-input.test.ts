import { describe, expect, it } from "vitest";
import { WHEEL_NOTCH_ZOOM, isTrackpad, twoFingerIntent, wheelIntent } from "./camera-input";

const wheel = (deltaY: number, rest: Partial<Parameters<typeof wheelIntent>[0]> = {}) => ({
  deltaX: 0,
  deltaY,
  deltaMode: 0,
  ctrlKey: false,
  ...rest,
});

describe("the wheel", () => {
  it("tells a mouse wheel from a trackpad", () => {
    expect(isTrackpad(wheel(100))).toBe(false);
    expect(isTrackpad(wheel(120))).toBe(false);
    expect(isTrackpad(wheel(3, { deltaMode: 1 }))).toBe(false);
    expect(isTrackpad(wheel(4))).toBe(true);
    expect(isTrackpad(wheel(52.5))).toBe(true);
    expect(isTrackpad(wheel(0, { deltaX: 6 }))).toBe(true);
  });

  it("zooms a clear step per mouse notch, the same in every browser", () => {
    expect(wheelIntent(wheel(100)).zoom).toBeCloseTo(WHEEL_NOTCH_ZOOM);
    expect(wheelIntent(wheel(-100)).zoom).toBeCloseTo(1 / WHEEL_NOTCH_ZOOM);
    // Firefox counts lines: 3 lines is one notch.
    expect(wheelIntent(wheel(3, { deltaMode: 1 })).zoom).toBeCloseTo(
      Math.pow(WHEEL_NOTCH_ZOOM, 0.48),
    );
  });

  it("zooms at least twice as fast per notch as before", () => {
    const before = Math.exp(100 * 0.0014);
    expect(Math.log(wheelIntent(wheel(100)).zoom)).toBeGreaterThan(2 * Math.log(before));
  });

  it("zooms in on a trackpad pinch outwards, and out on a pinch inwards", () => {
    expect(wheelIntent(wheel(-10, { ctrlKey: true })).zoom).toBeLessThan(0.9);
    expect(wheelIntent(wheel(10, { ctrlKey: true })).zoom).toBeGreaterThan(1.1);
    expect(wheelIntent(wheel(10, { ctrlKey: true })).yaw).toBe(0);
  });

  it("turns on a sideways trackpad swipe and tilts on an up-and-down one, without zooming", () => {
    const sideways = wheelIntent(wheel(0, { deltaX: 20 }));
    expect(sideways.yaw).not.toBe(0);
    expect(sideways.pitch).toBe(0);
    expect(sideways.zoom).toBe(1);
    const down = wheelIntent(wheel(20));
    expect(down.yaw).toBe(0);
    expect(down.pitch).not.toBe(0);
    expect(down.zoom).toBe(1);
    // Mostly sideways with a little drift turns only.
    expect(wheelIntent(wheel(3, { deltaX: 20 })).pitch).toBe(0);
  });

  it("still zooms with a mouse wheel", () => {
    expect(wheelIntent(wheel(100)).pitch).toBe(0);
    expect(wheelIntent(wheel(100)).yaw).toBe(0);
  });

  it("never jumps on a huge delta", () => {
    expect(wheelIntent(wheel(5000)).zoom).toBeLessThanOrEqual(Math.pow(WHEEL_NOTCH_ZOOM, 3) + 1e-9);
    expect(wheelIntent(wheel(5000, { ctrlKey: true })).zoom).toBeLessThan(2.1);
  });
});

describe("two fingers", () => {
  const p = (x: number, y: number) => ({ x, y });

  it("zoom in when spread apart and out when pinched together, and nothing else", () => {
    const apart = twoFingerIntent([p(100, 100), p(200, 100)], [p(50, 100), p(250, 100)]);
    expect(apart.zoom).toBe(0.5);
    expect(apart.yaw).toBe(0);
    expect(apart.pitch).toBe(0);
    expect(twoFingerIntent([p(50, 100), p(250, 100)], [p(100, 100), p(200, 100)]).zoom).toBe(2);
  });

  it("turn when both slide sideways, one way and the other", () => {
    const right = twoFingerIntent([p(100, 200), p(200, 200)], [p(130, 200), p(230, 200)]);
    expect(right.yaw).toBeLessThan(0);
    expect(right.pitch).toBe(0);
    expect(right.zoom).toBe(1);
    const left = twoFingerIntent([p(100, 200), p(200, 200)], [p(70, 200), p(170, 200)]);
    expect(left.yaw).toBeGreaterThan(0);
  });

  it("turn when twisted", () => {
    const twist = twoFingerIntent([p(100, 100), p(200, 100)], [p(100, 110), p(200, 90)]);
    expect(twist.yaw).toBeLessThan(0);
    expect(twist.pitch).toBe(0);
  });

  it("tilt when both slide up or down together", () => {
    const up = twoFingerIntent([p(100, 200), p(200, 200)], [p(100, 170), p(200, 170)]);
    expect(up.pitch).toBeLessThan(0);
    expect(up.yaw).toBe(0);
    const down = twoFingerIntent([p(100, 200), p(200, 200)], [p(100, 230), p(200, 230)]);
    expect(down.pitch).toBeGreaterThan(0);
  });

  it("do not tilt or turn from a wobble during a pinch", () => {
    const pinch = twoFingerIntent([p(100, 200), p(200, 200)], [p(80, 197), p(222, 197)]);
    expect(pinch.pitch).toBe(0);
    expect(pinch.zoom).toBeLessThan(1);
  });
});
