"use client";

import { useEffect, useState } from "react";

/**
 * The current server time, ticking once a second. It is the device clock plus
 * the offset measured from the last server response, never the device clock
 * alone.
 */
export function useServerNow(clockOffsetMs: number): number {
  const [now, setNow] = useState(() => Date.now() + clockOffsetMs);
  useEffect(() => {
    const update = () => setNow(Date.now() + clockOffsetMs);
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [clockOffsetMs]);
  return now;
}

const two = (value: number) => String(value).padStart(2, "0");

/**
 * Splits a duration into hours, minutes and seconds. A part second counts as a
 * whole one, so the display reaches zero exactly at the deadline, not before.
 */
export function splitRemaining(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return {
    hours: Math.floor(total / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}

export function DeadlineCountdown({
  deadlineAt,
  serverNow,
  resolving,
  label = "Time left to choose",
  resolvingHref,
}: {
  deadlineAt: string;
  /** Server time in milliseconds, from useServerNow. */
  serverNow: number;
  /** True when the server says the year is being resolved. */
  resolving: boolean;
  /** What the countdown is counting down to, in words. */
  label?: string;
  /** Where the holding screen is, if this page offers it. */
  resolvingHref?: string;
}) {
  const remaining = Date.parse(deadlineAt) - serverNow;

  if (resolving || remaining <= 0) {
    return (
      <div role="status" className="rounded-lg border border-amber-800 p-4">
        <p className="font-medium text-amber-200">The year is resolving</p>
        <p className="mt-1 text-sm text-stone-400">
          Choices are closed. This page updates by itself when the new year begins.
        </p>
        {resolvingHref && (
          <a href={resolvingHref} className="mt-2 inline-block text-sm underline">
            Wait on the resolving screen
          </a>
        )}
      </div>
    );
  }

  const { hours, minutes, seconds } = splitRemaining(remaining);
  return (
    <div className="rounded-lg border border-stone-800 p-4">
      <p className="text-sm text-stone-400">{label}</p>
      <p
        role="timer"
        aria-label={`${hours} hours, ${minutes} minutes and ${seconds} seconds until the deadline`}
        className="mt-1 font-mono text-3xl tabular-nums"
      >
        {two(hours)}:{two(minutes)}:{two(seconds)}
      </p>
      <p className="mt-1 text-xs text-stone-500">The year ends at 00:00 UTC.</p>
    </div>
  );
}
