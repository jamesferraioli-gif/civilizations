"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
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
 * The free-fly camera. It looks at a point on the ground from a distance:
 *
 *   drag                 move over the land      (one finger on a touch screen)
 *   right-drag, or Shift turn and tilt
 *   wheel, or pinch      zoom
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
    const pointers = new Map<number, { x: number; y: number }>();
    let pinch = 0;

    const pan = (dx: number, dy: number) => {
      const g = goal.current;
      const scale = g.distance * 0.0017;
      const sin = Math.sin(g.yaw);
      const cos = Math.cos(g.yaw);
      g.x -= (dx * cos + dy * sin) * scale;
      g.z -= (-dx * sin + dy * cos) * scale;
    };

    const down = (event: PointerEvent) => {
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      canvas.setPointerCapture(event.pointerId);
      pinch = 0;
    };
    const move = (event: PointerEvent) => {
      const last = pointers.get(event.pointerId);
      if (!last) return;
      const dx = event.clientX - last.x;
      const dy = event.clientY - last.y;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size >= 2) {
        const [a, b] = [...pointers.values()];
        const spread = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        if (pinch > 0 && spread > 0) goal.current.distance *= pinch / spread;
        pinch = spread;
      } else if (event.buttons === 2 || event.shiftKey) {
        goal.current.yaw -= dx * 0.005;
        goal.current.pitch = clamp(goal.current.pitch + dy * 0.004, MIN_PITCH, MAX_PITCH);
      } else {
        pan(dx, dy);
      }
    };
    const up = (event: PointerEvent) => {
      pointers.delete(event.pointerId);
      pinch = 0;
    };
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      goal.current.distance *= Math.exp(clamp(event.deltaY, -240, 240) * 0.0014);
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
      g.distance *= Math.exp(zoom * 1.6 * delta);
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
