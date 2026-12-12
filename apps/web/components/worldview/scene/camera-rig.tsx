"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import {
  HOLD_RATE,
  type Point,
  TAP_STEP,
  cameraButtons,
  twoFingerIntent,
  wheelIntent,
} from "../camera-input";
import { type Bounds, type Placed, nearestRegion } from "../layout";
import { useView } from "../store";
import { ZOOM, type ZoomLevel, zoomLevel } from "../zoom";

/** Where the camera is looking, updated every frame. The sun's shadows follow it. */
export const cameraFocus = { x: 0, z: 0, distance: ZOOM.start as number };

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const MIN_PITCH = 0.22;
const MAX_PITCH = 1.45;
const TYPING = /^(input|textarea|select)$/i;

/**
 * The free-fly camera. It looks at a point on the ground from a distance. The
 * controls are in camera-input.ts; in short:
 *
 *   drag, or one finger          move over the land
 *   two fingers                  slide sideways or twist to turn, up or down to tilt
 *   pinch, or the mouse wheel    zoom
 *   Shift-, Ctrl- or right-drag  turn and tilt
 *   on-screen buttons            zoom, turn, tilt
 *   W A S D, arrows      move        Q E  turn        + -  zoom
 *
 * The point it looks at never leaves the discovered land, so nobody gets lost
 * in empty space. Everything lives in refs and is applied once a frame: moving
 * the camera re-renders nothing.
 */
export function CameraRig({ placed, bounds }: { placed: readonly Placed[]; bounds: Bounds }) {
  const camera = useThree((state) => state.camera);
  const canvas = useThree((state) => state.gl.domElement);
  const flyTo = useView((state) => state.flyTo);

  const goal = useRef({ x: 0, z: 0, distance: ZOOM.start as number, yaw: 0.5, pitch: 0.8 });
  const now = useRef({ x: 0, z: 0, distance: ZOOM.start as number, yaw: 0.5, pitch: 0.8 });
  const keys = useRef(new Set<string>());
  // Fingers on the screen, and where the two used for a gesture were last frame.
  // A phone reports each finger in its own event, so a two-finger gesture is
  // read once a frame from both, never from one finger moving alone: one finger
  // moving alone looks like a pinch, and a slide of both would cancel itself out.
  const pointers = useRef(new Map<number, Point>());
  const pair = useRef<{ ids: [number, number]; at: [Point, Point] } | null>(null);
  const level = useRef<ZoomLevel | null>(null);
  const focused = useRef<number | null | undefined>(undefined);
  // The frame loop reads the latest land through refs, so new data never restarts it.
  const boundsRef = useRef(bounds);
  const placedRef = useRef(placed);
  useEffect(() => {
    boundsRef.current = bounds;
    placedRef.current = placed;
  }, [bounds, placed]);

  useEffect(() => {
    if (!flyTo) return;
    goal.current.x = flyTo.x;
    goal.current.z = flyTo.z;
    goal.current.distance = flyTo.distance;
  }, [flyTo]);

  useEffect(() => {
    const fingers = pointers.current;

    const pan = (dx: number, dy: number) => {
      const g = goal.current;
      const scale = g.distance * 0.0017;
      const sin = Math.sin(g.yaw);
      const cos = Math.cos(g.yaw);
      g.x -= (dx * cos + dy * sin) * scale;
      g.z -= (-dx * sin + dy * cos) * scale;
    };

    const down = (event: PointerEvent) => {
      fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      canvas.setPointerCapture(event.pointerId);
    };
    const move = (event: PointerEvent) => {
      const last = fingers.get(event.pointerId);
      if (!last) return;
      const next = { x: event.clientX, y: event.clientY };
      fingers.set(event.pointerId, next);
      // Two or more fingers: the frame loop reads the gesture from all of them.
      if (fingers.size >= 2) return;
      const dx = next.x - last.x;
      const dy = next.y - last.y;
      if (event.buttons === 2 || event.shiftKey || event.ctrlKey) {
        goal.current.yaw -= dx * 0.006;
        goal.current.pitch = clamp(goal.current.pitch + dy * 0.005, MIN_PITCH, MAX_PITCH);
      } else {
        pan(dx, dy);
      }
    };
    const up = (event: PointerEvent) => {
      fingers.delete(event.pointerId);
    };
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const intent = wheelIntent(event);
      goal.current.distance *= intent.zoom;
      goal.current.yaw += intent.yaw;
      goal.current.pitch = clamp(goal.current.pitch + intent.pitch, MIN_PITCH, MAX_PITCH);
    };
    const menu = (event: Event) => event.preventDefault();
    const keyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (TYPING.test(target.tagName) || target.isContentEditable)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      keys.current.add(event.key.toLowerCase());
    };
    const keyUp = (event: KeyboardEvent) => keys.current.delete(event.key.toLowerCase());
    const blur = () => keys.current.clear();

    canvas.style.setProperty("touch-action", "none");
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("wheel", wheel, { passive: false });
    canvas.addEventListener("contextmenu", menu);
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", keyUp);
    window.addEventListener("blur", blur);
    return () => {
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("wheel", wheel);
      canvas.removeEventListener("contextmenu", menu);
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("blur", blur);
    };
  }, [canvas]);

  useFrame((_, delta) => {
    const g = goal.current;
    const held = keys.current;

    // Two fingers: compare where both are now with where both were last frame.
    const fingers = pointers.current;
    if (fingers.size >= 2) {
      const ids = [...fingers.keys()].slice(0, 2) as [number, number];
      const at: [Point, Point] = [fingers.get(ids[0])!, fingers.get(ids[1])!];
      const last = pair.current;
      if (last && last.ids[0] === ids[0] && last.ids[1] === ids[1]) {
        const intent = twoFingerIntent(last.at, at);
        g.distance *= intent.zoom;
        g.yaw += intent.yaw;
        g.pitch = clamp(g.pitch + intent.pitch, MIN_PITCH, MAX_PITCH);
      }
      pair.current = { ids, at: [{ ...at[0] }, { ...at[1] }] };
    } else {
      pair.current = null;
    }

    // The on-screen buttons: a tap is one step, holding keeps going.
    for (const action of cameraButtons.taps.splice(0)) {
      const step = TAP_STEP[action];
      if (step.zoom) g.distance *= step.zoom;
      if (step.yaw) g.yaw += step.yaw;
      if (step.pitch) g.pitch = clamp(g.pitch + step.pitch, MIN_PITCH, MAX_PITCH);
    }
    for (const action of cameraButtons.held) {
      const rate = HOLD_RATE[action];
      if (rate.zoom) g.distance *= Math.exp(rate.zoom * delta);
      if (rate.yaw) g.yaw += rate.yaw * delta;
      if (rate.pitch) g.pitch = clamp(g.pitch + rate.pitch * delta, MIN_PITCH, MAX_PITCH);
    }

    if (held.size > 0) {
      const step = g.distance * 0.9 * delta;
      const forward =
        (held.has("w") || held.has("arrowup") ? 1 : 0) -
        (held.has("s") || held.has("arrowdown") ? 1 : 0);
      const right =
        (held.has("d") || held.has("arrowright") ? 1 : 0) -
        (held.has("a") || held.has("arrowleft") ? 1 : 0);
      const sin = Math.sin(g.yaw);
      const cos = Math.cos(g.yaw);
      g.x += (right * cos - forward * sin) * step;
      g.z += (-right * sin - forward * cos) * step;
      g.yaw += ((held.has("q") ? 1 : 0) - (held.has("e") ? 1 : 0)) * 1.4 * delta;
      const zoom =
        (held.has("-") || held.has("_") ? 1 : 0) - (held.has("+") || held.has("=") ? 1 : 0);
      g.distance *= Math.exp(zoom * 2.4 * delta);
    }
    const limits = boundsRef.current;
    g.x = clamp(g.x, limits.minX, limits.maxX);
    g.z = clamp(g.z, limits.minZ, limits.maxZ);
    g.distance = clamp(g.distance, ZOOM.closest, ZOOM.farthest);

    const ease = 1 - Math.exp(-delta * 9);
    const n = now.current;
    n.x += (g.x - n.x) * ease;
    n.z += (g.z - n.z) * ease;
    n.distance += (g.distance - n.distance) * ease;
    n.yaw += (g.yaw - n.yaw) * ease;
    n.pitch += (g.pitch - n.pitch) * ease;

    const flat = Math.cos(n.pitch) * n.distance;
    camera.position.set(
      n.x + Math.sin(n.yaw) * flat,
      Math.sin(n.pitch) * n.distance + 1,
      n.z + Math.cos(n.yaw) * flat,
    );
    camera.lookAt(n.x, 1, n.z);
    cameraFocus.x = n.x;
    cameraFocus.z = n.z;
    cameraFocus.distance = n.distance;

    const nextLevel = zoomLevel(n.distance, level.current);
    const nextFocus = nearestRegion(placedRef.current, n.x, n.z)?.region.id ?? null;
    if (nextLevel !== level.current || nextFocus !== focused.current) {
      level.current = nextLevel;
      focused.current = nextFocus;
      useView.getState().setCamera(nextLevel, nextFocus);
    }
  });

  return null;
}
