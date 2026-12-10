"use client";

import { type Turn, eraName } from "../../lib/turn";

/**
 * One screen shown to a newborn before their first action. It stands in place
 * of the action cards until it is dismissed, and is shown once per character.
 */
export function NewbornBriefing({
  turn,
  pending,
  error,
  onBegin,
}: {
  turn: Turn;
  pending: boolean;
  error: string | null;
  onBegin: () => void;
}) {
  const points: [string, string][] = [
    [
      "One action a year",
      "Each real day is one year. Choose one action before 00:00 UTC. You can change it until then.",
    ],
    [
      "Choices are blind",
      "Nobody sees what anyone else chose, and nobody sees yours. Only totals are ever shown, such as how many people are alive.",
    ],
    [
      `If you choose nothing, you ${turn.default_action_label}`,
      "A missed turn still counts against you. Each one in a row multiplies your risk, and choosing any action resets it.",
    ],
    [
      "Death is part of it",
      "Sickness, hunger and disasters take people every year. When your character dies, your gold is gone and your lineage waits in line to be born again.",
    ],
  ];

  return (
    <section
      role="dialog"
      aria-modal="true"
      aria-labelledby="briefing-heading"
      className="mx-auto flex min-h-[70vh] max-w-xl flex-col justify-center gap-6"
    >
      <header className="space-y-2">
        <p className="text-sm text-stone-400">
          Year {turn.world.year} of the {eraName(turn.world.era)}
        </p>
        <h2 id="briefing-heading" className="text-3xl font-semibold tracking-tight">
          <span className="text-amber-200">{turn.lineage.name}</span> is born
        </h2>
        <p className="text-stone-400">
          You are one of the living in {turn.character.region.name}. Here is what you need to know.
        </p>
      </header>

      <dl className="space-y-4">
        {points.map(([title, text]) => (
          <div key={title}>
            <dt className="font-medium">{title}</dt>
            <dd className="mt-1 text-sm text-stone-400">{text}</dd>
          </div>
        ))}
      </dl>

      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={onBegin}
        disabled={pending}
        className="rounded-md bg-stone-100 px-4 py-3 font-medium text-stone-900 disabled:opacity-60"
      >
        {pending ? "One moment…" : "Begin"}
      </button>
    </section>
  );
}
