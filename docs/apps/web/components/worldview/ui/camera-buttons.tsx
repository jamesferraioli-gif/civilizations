"use client";

import { useEffect, useRef } from "react";
import { type CameraAction, cameraButtons } from "../camera-input";

const HOLD_AFTER_MS = 250;

const BUTTONS: { action: CameraAction; label: string; symbol: string }[] = [
  { action: "zoomIn", label: "Zoom in", symbol: "+" },
  { action: "zoomOut", label: "Zoom out", symbol: "−" },
  { action: "turnLeft", label: "Turn left", symbol: "⟲" },
  { action: "turnRight", label: "Turn right", symbol: "⟳" },
  { action: "tiltUp", label: "Look from above", symbol: "⤒" },
  { action: "tiltDown", label: "Look from the side", symbol: "⤓" },
];

/**
 * Zoom, turn and tilt buttons over the 3D view, for phones and trackpads where
 * right-dragging is not an option. A tap moves one step; holding keeps moving.
 */
export function CameraButtons() {
  const timers = useRef(new Map<CameraAction, number>());

  useEffect(() => {
    const running = timers.current;
    return () => {
      running.forEach((timer) => window.clearTimeout(timer));
      cameraButtons.held.clear();
    };
  }, []);

  const press = (action: CameraAction) => {
    cameraButtons.taps.push(action);
    timers.current.set(
      action,
      window.setTimeout(() => cameraButtons.held.add(action), HOLD_AFTER_MS),
    );
  };
  const release = (action: CameraAction) => {
    window.clearTimeout(timers.current.get(action));
    timers.current.delete(action);
    cameraButtons.held.delete(action);
  };

  return (
    <div
      role="group"
      aria-label="Camera"
      className="absolute left-3 top-1/2 z-10 grid -translate-y-1/2 grid-cols-2 gap-1 rounded-lg bg-stone-950/80 p-1 sm:top-[55%]"
    >
      {BUTTONS.map(({ action, label, symbol }) => (
        <button
          key={action}
          type="button"
          aria-label={label}
          title={label}
          onPointerDown={(event) => {
            event.preventDefault();
            press(action);
          }}
          onPointerUp={() => release(action)}
          onPointerLeave={() => release(action)}
          onPointerCancel={() => release(action)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              if (!event.repeat) cameraButtons.taps.push(action);
            }
          }}
          onContextMenu={(event) => event.preventDefault()}
          className="grid h-10 w-10 touch-none select-none place-items-center rounded-md text-lg text-stone-100 hover:bg-stone-800 active:bg-stone-700"
        >
          <span aria-hidden="true">{symbol}</span>
        </button>
      ))}
    </div>
  );
}
