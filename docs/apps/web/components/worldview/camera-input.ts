/**
 * How touch, trackpad, mouse and on-screen buttons move the camera, as plain
 * maths so it can be tested without a browser. camera-rig.tsx applies the
 * results.
 *
 *   one finger, or drag with a mouse or trackpad     move over the land
 *   two fingers on a touch screen                    pinch to zoom, twist to turn,
 *                                                    slide both up or down to tilt
 *   trackpad: pinch                                  zoom
 *   trackpad: two-finger swipe                       up and down zoom, sideways turns
 *   mouse wheel                                      zoom
 *   Shift-drag, Ctrl-drag or right-drag              turn and tilt
 *   on-screen buttons                                zoom, turn and tilt
 */

/** What one wheel event asks for: multiply the distance by `zoom`, add `yaw` radians. */
export interface WheelIntent {
  zoom: number;
  yaw: number;
}

export interface WheelLike {
  deltaX: number;
  deltaY: number;
  /** 0 pixels, 1 lines, 2 pages. */
  deltaMode: number;
  /** Set by browsers on a trackpad pinch. */
  ctrlKey: boolean;
}

const LINE_PIXELS = 16;
const PAGE_PIXELS = 800;

/** One notch of a mouse wheel zooms by about this much. */
export const WHEEL_NOTCH_ZOOM = 1.35;
/** A full trackpad pinch (about 100 px of delta) zooms by about this much. */
const PINCH_PER_PIXEL = 0.012;
/** A trackpad swipe: per pixel, zoom and turn. */
const SWIPE_ZOOM_PER_PIXEL = 0.006;
const SWIPE_TURN_PER_PIXEL = 0.006;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/**
 * A mouse wheel sends whole notches (100 or 120 pixels, or 1 to 3 lines). A
 * trackpad sends many small pixel steps, often with a sideways part. Telling
 * them apart lets each feel right: a notch is a clear step, a swipe is smooth.
 */
export function isTrackpad(event: WheelLike): boolean {
  if (event.deltaMode !== 0) return false;
  if (event.deltaX !== 0) return true;
  const size = Math.abs(event.deltaY);
  return size < 50 || !Number.isInteger(event.deltaY);
}

export function wheelIntent(event: WheelLike): WheelIntent {
  const unit = event.deltaMode === 1 ? LINE_PIXELS : event.deltaMode === 2 ? PAGE_PIXELS : 1;
  const dx = event.deltaX * unit;
  const dy = event.deltaY * unit;

  if (event.ctrlKey) {
    // A trackpad pinch (or Ctrl and the wheel): spreading the fingers gives a
    // negative delta and should bring the land closer.
    return { zoom: Math.exp(clamp(dy, -60, 60) * PINCH_PER_PIXEL), yaw: 0 };
  }
  if (isTrackpad(event)) {
    return {
      zoom: Math.exp(clamp(dy, -80, 80) * SWIPE_ZOOM_PER_PIXEL),
      yaw: clamp(dx, -80, 80) * SWIPE_TURN_PER_PIXEL,
    };
  }
  // A mouse wheel: a steady step per notch, however the browser counts them.
  const notches = clamp(dy / 100, -3, 3);
  return { zoom: Math.pow(WHEEL_NOTCH_ZOOM, notches), yaw: 0 };
}

export interface Point {
  x: number;
  y: number;
}

/** What moving two fingers from `before` to `after` asks of the camera. */
export interface TwoFingerIntent {
  /** Multiply the distance by this. Below 1 comes closer. */
  zoom: number;
  /** Radians to turn. */
  yaw: number;
  /** Radians to tilt; positive looks more from above. */
  pitch: number;
  /** How far the midpoint moved, in pixels, to move over the land. */
  panX: number;
  panY: number;
}

const TILT_PER_PIXEL = 0.006;

export function twoFingerIntent(
  before: readonly [Point, Point],
  after: readonly [Point, Point],
): TwoFingerIntent {
  const [a0, b0] = before;
  const [a1, b1] = after;
  const spread0 = Math.hypot(a0.x - b0.x, a0.y - b0.y);
  const spread1 = Math.hypot(a1.x - b1.x, a1.y - b1.y);
  const angle0 = Math.atan2(b0.y - a0.y, b0.x - a0.x);
  const angle1 = Math.atan2(b1.y - a1.y, b1.x - a1.x);
  let turn = angle1 - angle0;
  if (turn > Math.PI) turn -= 2 * Math.PI;
  if (turn < -Math.PI) turn += 2 * Math.PI;

  const moveA = { x: a1.x - a0.x, y: a1.y - a0.y };
  const moveB = { x: b1.x - b0.x, y: b1.y - b0.y };
  const midX = (moveA.x + moveB.x) / 2;
  const midY = (moveA.y + moveB.y) / 2;

  // Both fingers sliding up or down together is a tilt, as in map apps. Anything
  // else (a pinch, a twist, a slide sideways) moves the land instead.
  const together = moveA.y * moveB.y > 0;
  const vertical = Math.abs(midY) > Math.abs(midX) * 1.5;
  const steady = Math.abs(spread1 - spread0) < Math.max(4, Math.abs(midY) * 0.5);
  const tilting = together && vertical && steady;

  return {
    zoom: spread0 > 0 && spread1 > 0 ? spread0 / spread1 : 1,
    yaw: turn,
    pitch: tilting ? -midY * TILT_PER_PIXEL : 0,
    panX: tilting ? 0 : midX,
    panY: tilting ? 0 : midY,
  };
}

/**
 * The on-screen buttons and the keyboard share these names. A tap moves one
 * step; holding keeps moving.
 */
export type CameraAction = "zoomIn" | "zoomOut" | "turnLeft" | "turnRight" | "tiltUp" | "tiltDown";

export const TAP_STEP: Record<CameraAction, { zoom?: number; yaw?: number; pitch?: number }> = {
  zoomIn: { zoom: 1 / 1.6 },
  zoomOut: { zoom: 1.6 },
  turnLeft: { yaw: Math.PI / 8 },
  turnRight: { yaw: -Math.PI / 8 },
  tiltUp: { pitch: 0.18 },
  tiltDown: { pitch: -0.18 },
};

/** Per second while held, after the first step. */
export const HOLD_RATE: Record<CameraAction, { zoom?: number; yaw?: number; pitch?: number }> = {
  zoomIn: { zoom: -2.2 },
  zoomOut: { zoom: 2.2 },
  turnLeft: { yaw: 1.6 },
  turnRight: { yaw: -1.6 },
  tiltUp: { pitch: 0.9 },
  tiltDown: { pitch: -0.9 },
};

/**
 * Button presses waiting for the camera. The buttons live outside the 3D
 * canvas, so they leave their requests here and the camera reads them each
 * frame. Nothing re-renders.
 */
export const cameraButtons = {
  taps: [] as CameraAction[],
  held: new Set<CameraAction>(),
};
