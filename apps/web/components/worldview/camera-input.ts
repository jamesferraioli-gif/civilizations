/**
 * How touch, trackpad, mouse and on-screen buttons move the camera, as plain
 * maths so it can be tested without a browser. camera-rig.tsx applies the
 * results.
 *
 *   one finger, or drag with a mouse or trackpad     move over the land
 *   two fingers on a touch screen                    slide sideways or twist to turn,
 *                                                    slide up or down to tilt, pinch to zoom
 *   trackpad: two-finger swipe                       sideways turns, up and down tilts
 *   trackpad: pinch                                  zoom
 *   mouse wheel                                      zoom
 *   Shift-drag, Ctrl-drag or right-drag              turn and tilt
 *   on-screen buttons                                zoom, turn and tilt
 *
 * Two fingers never move the land: one finger does that. So two fingers are
 * always about the view, the same on a phone and on a trackpad.
 */

/** What one wheel event asks for: multiply the distance by `zoom`, add `yaw` and `pitch` radians. */
export interface WheelIntent {
  zoom: number;
  yaw: number;
  pitch: number;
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
/** A trackpad swipe: per pixel, turn and tilt. */
const SWIPE_TURN_PER_PIXEL = 0.008;
const SWIPE_TILT_PER_PIXEL = 0.005;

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
    return { zoom: Math.exp(clamp(dy, -60, 60) * PINCH_PER_PIXEL), yaw: 0, pitch: 0 };
  }
  if (isTrackpad(event)) {
    // Two fingers swiping: sideways turns, up and down tilts. Whichever way the
    // fingers mostly move wins, so a turn does not wobble the tilt.
    const sideways = Math.abs(dx) >= Math.abs(dy);
    return {
      zoom: 1,
      yaw: sideways ? clamp(dx, -80, 80) * SWIPE_TURN_PER_PIXEL : 0,
      pitch: sideways ? 0 : -clamp(dy, -80, 80) * SWIPE_TILT_PER_PIXEL,
    };
  }
  // A mouse wheel: a steady step per notch, however the browser counts them.
  const notches = clamp(dy / 100, -3, 3);
  return { zoom: Math.pow(WHEEL_NOTCH_ZOOM, notches), yaw: 0, pitch: 0 };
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
}

const TOUCH_TURN_PER_PIXEL = 0.008;
const TOUCH_TILT_PER_PIXEL = 0.005;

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
  let twist = angle1 - angle0;
  if (twist > Math.PI) twist -= 2 * Math.PI;
  if (twist < -Math.PI) twist += 2 * Math.PI;

  // How far the pair moved together: the midpoint.
  const midX = (a1.x - a0.x + b1.x - b0.x) / 2;
  const midY = (a1.y - a0.y + b1.y - b0.y) / 2;
  const slide = Math.hypot(midX, midY);

  // A pinch changes the spread more than it moves the pair: then it only zooms,
  // and stray movement of the midpoint is ignored.
  const pinching = Math.abs(spread1 - spread0) > Math.max(2, slide);
  const zoom = spread0 > 0 && spread1 > 0 ? spread0 / spread1 : 1;
  if (pinching) return { zoom, yaw: twist, pitch: 0 };

  // Sliding both fingers: sideways turns, up and down tilts, whichever is more.
  const sideways = Math.abs(midX) >= Math.abs(midY);
  return {
    zoom,
    yaw: twist + (sideways ? -midX * TOUCH_TURN_PER_PIXEL : 0),
    pitch: sideways ? 0 : midY * TOUCH_TILT_PER_PIXEL,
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
