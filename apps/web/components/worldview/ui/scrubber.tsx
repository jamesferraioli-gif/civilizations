"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { WorldScene } from "../../../lib/worldview";
import { REPLAY_SPEEDS, useReplay } from "../store";
import { timelineEnd } from "../use-scene";

/** While the handle is dragged, the year asked for is only sent once it has rested this long. */
export const DRAG_SETTLE_MS = 140;

/**
 * The timeline. Drag the handle, or use the arrow keys, to see the world as it
 * was in any past year; press play to watch it grow and collapse.
 *
 * `current` is the world as it is now (or as it ended): it gives the timeline
 * its length and its cataclysm marks. `loading` and `problem` describe the year
 * being fetched; the scene keeps showing the last year until the new one is in.
 */
export function Scrubber({
  current,
  loading,
  problem,
}: {
  current: WorldScene;
  loading: boolean;
  problem: string | null;
}) {
  const { mode, year, playing, speed, showYear, returnToLive, setPlaying, setSpeed } = useReplay();
  const end = timelineEnd(current);
  const active = current.world.status === "active";
  const shown = mode === "replay" && year !== null ? Math.min(year, end) : end;

  // The handle moves at once; the year it asks for follows when it rests.
  const [dragged, setDragged] = useState<number | null>(null);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (settle.current && clearTimeout(settle.current)), []);

  const go = (target: number) => {
    const next = Math.min(end, Math.max(1, target));
    // The far end of a living world is the present, not a replay of it.
    if (next >= end && active) returnToLive();
    else showYear(next);
  };

  const drag = (value: number) => {
    setPlaying(false);
    setDragged(value);
    if (settle.current) clearTimeout(settle.current);
    settle.current = setTimeout(() => {
      go(value);
      setDragged(null);
    }, DRAG_SETTLE_MS);
  };

  // Playing steps one year at a time and stops at the end.
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      const state = useReplay.getState();
      const from = state.mode === "replay" && state.year !== null ? state.year : end;
      if (from + 1 >= end) {
        state.setPlaying(false);
        if (active) state.returnToLive();
        else state.showYear(end);
      } else {
        state.showYear(from + 1);
      }
    }, 1000 / speed);
    return () => clearInterval(timer);
  }, [playing, speed, end, active]);

  const play = () => {
    if (playing) return setPlaying(false);
    // Playing from the end starts again from the beginning.
    if (shown >= end) showYear(1);
    setPlaying(true);
  };

  const handle = dragged ?? shown;
  const replaying = mode === "replay" && year !== null;
  const marks = current.cataclysm_years.filter((mark) => mark >= 1 && mark <= end);

  return (
    <section
      aria-label="Timeline"
      className="rounded-lg border border-stone-700 bg-stone-950/95 p-3 text-sm"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p role="status" aria-live="polite" className="font-medium">
          {replaying || dragged !== null ? (
            <>
              Viewing year {handle}
              <span className="font-normal text-stone-400"> of {end}</span>
            </>
          ) : active ? (
            <>Live: year {end}</>
          ) : (
            <>
              World {current.world.number} ended in year {end}
            </>
          )}
          {loading && <span className="font-normal text-stone-400"> · loading…</span>}
        </p>
        {replaying && active && (
          <button
            type="button"
            onClick={returnToLive}
            className="rounded-md bg-amber-400 px-3 py-1 font-medium text-stone-950"
          >
            Return to live
          </button>
        )}
        {!active && (
          <Link href="/world" className="underline underline-offset-4">
            Go to the living world
          </Link>
        )}
      </div>

      {problem && (
        <p role="alert" className="mb-2 text-amber-200">
          {problem}
        </p>
      )}

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={play}
          aria-label={playing ? "Pause" : "Play"}
          disabled={end <= 1}
          className="w-9 rounded border border-stone-700 py-1 disabled:opacity-40"
        >
          {playing ? "❚❚" : "▶"}
        </button>
        <button
          type="button"
          onClick={() => go(shown - 1)}
          aria-label="Back one year"
          disabled={shown <= 1}
          className="w-9 rounded border border-stone-700 py-1 disabled:opacity-40"
        >
          ‹
        </button>
        <div className="relative flex-1">
          <input
            type="range"
            aria-label="Year"
            min={1}
            max={Math.max(end, 1)}
            step={1}
            value={handle}
            disabled={end <= 1}
            onChange={(event) => drag(Number(event.target.value))}
            className="w-full accent-amber-400"
          />
          {/* A mark for each year a cataclysm struck. */}
          <div aria-hidden className="pointer-events-none absolute inset-x-2 -bottom-1 h-1.5">
            {marks.map((mark) => (
              <span
                key={mark}
                data-testid="cataclysm-mark"
                className="absolute h-1.5 w-0.5 bg-red-400"
                style={{ left: `${end > 1 ? ((mark - 1) / (end - 1)) * 100 : 0}%` }}
              />
            ))}
          </div>
        </div>
        <button
          type="button"
          onClick={() => go(shown + 1)}
          aria-label="Forward one year"
          disabled={shown >= end}
          className="w-9 rounded border border-stone-700 py-1 disabled:opacity-40"
        >
          ›
        </button>
        <label className="flex items-center gap-1 text-xs text-stone-300">
          <span className="sr-only">Speed</span>
          <select
            aria-label="Speed"
            value={speed}
            onChange={(event) =>
              setSpeed(Number(event.target.value) as (typeof REPLAY_SPEEDS)[number])
            }
            className="rounded border border-stone-700 bg-stone-950 px-1 py-1"
          >
            {REPLAY_SPEEDS.map((option) => (
              <option key={option} value={option}>
                {option}×
              </option>
            ))}
          </select>
        </label>
      </div>
    </section>
  );
}
