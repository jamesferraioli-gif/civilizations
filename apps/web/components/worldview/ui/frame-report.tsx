"use client";

import { useEffect, useState } from "react";
import type { Capability, Tier } from "../quality";

/**
 * Measures the frame rate for a set time and shows the result as text that can
 * be copied into docs/performance.md. Opened with `?measure=60` on the world's
 * address, on whatever device is being judged.
 */
export function FrameReport({
  seconds,
  tier,
  capability,
  people,
}: {
  seconds: number;
  tier: Tier;
  capability: Capability | null;
  people: number;
}) {
  const [samples, setSamples] = useState<number[]>([]);
  const done = samples.length >= seconds;

  useEffect(() => {
    if (done) return;
    const timer = setInterval(() => {
      const fps = window.__civFps;
      if (typeof fps === "number") setSamples((before) => [...before, fps]);
    }, 1000);
    return () => clearInterval(timer);
  }, [done]);

  const average = samples.reduce((sum, fps) => sum + fps, 0) / Math.max(1, samples.length);
  const report = [
    `seconds: ${samples.length}`,
    `average fps: ${average.toFixed(1)}`,
    `lowest second: ${Math.min(...samples, Infinity).toFixed(1)}`,
    `tier: ${tier}`,
    `living in the world: ${people}`,
    `renderer: ${capability?.renderer ?? "not reported"}`,
    `cores: ${capability?.cores ?? "not reported"}`,
  ].join("\n");

  return (
    <section
      aria-label="Frame rate report"
      className="rounded-lg border border-stone-700 p-3 text-sm"
    >
      <h2 className="font-semibold">
        {done ? "Frame rate report" : `Measuring: ${samples.length} of ${seconds} seconds`}
      </h2>
      {done && (
        <pre data-testid="frame-report" className="mt-2 whitespace-pre-wrap text-stone-300">
          {report}
        </pre>
      )}
    </section>
  );
}
