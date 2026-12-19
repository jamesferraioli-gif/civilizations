"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { type Prediction, type PredictionKind, type QueueStanding, plural } from "../../lib/world";

const QUESTIONS: Record<PredictionKind, (years: number) => string> = {
  die_off_this_year: () => "Will there be a die-off this year?",
  era_advance_within_10: (years) =>
    `Will the civilization reach a new era within ${plural(years, "year")}?`,
};
const KINDS = Object.keys(QUESTIONS) as PredictionKind[];

const answerText = (answer: boolean) => (answer ? "Yes" : "No");

function outcome(prediction: Prediction): string {
  if (!prediction.resolved) {
    return prediction.kind === "die_off_this_year"
      ? "Settled when this year resolves."
      : `Settled by year ${prediction.resolves_by_year}.`;
  }
  return prediction.correct ? "Right." : "Wrong.";
}

async function postPrediction(input: { kind: PredictionKind; answer: boolean }) {
  let response: Response;
  try {
    response = await fetch("/api/me/prediction", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
  } catch {
    throw new Error("Could not reach the server. Your guess was not saved.");
  }
  // Already made, from another tab: the page just needs to show it.
  if (!response.ok && response.status !== 409) {
    const body = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message ?? "Your guess could not be saved.");
  }
  return response.json();
}

/** A share of the line as a percentage, with no more detail than it carries. */
const percent = (share: number) => `${Number((share * 100).toFixed(2))}%`;

/**
 * The one thing the waiting can do: guess at what is coming. One guess a game
 * year. A right guess earns foresight: a share of the line, which moves its
 * holder up by that share of however many are waiting. A guess changes nothing
 * in the world.
 */
export function Predictions({
  predictions,
  year,
}: {
  predictions: NonNullable<QueueStanding["predictions"]>;
  year: number;
}) {
  const client = useQueryClient();
  const [kind, setKind] = useState<PredictionKind>("die_off_this_year");
  const submit = useMutation<unknown, Error, { kind: PredictionKind; answer: boolean }>({
    mutationFn: postPrediction,
    onSuccess: () => client.invalidateQueries({ queryKey: ["queue"] }),
  });
  const made = predictions.this_year;
  const atCap = predictions.foresight >= predictions.foresight_cap;

  return (
    <section aria-label="Predictions" className="space-y-3 rounded-lg border border-stone-800 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-medium">Guess what is coming</h2>
        <p className="text-sm text-stone-300">
          Foresight:{" "}
          <span className="font-semibold tabular-nums">
            {percent(predictions.foresight)} of the line
          </span>
          {predictions.places_now ? (
            <span className="text-stone-400">
              {" "}
              · {plural(predictions.places_now, "place")} today
            </span>
          ) : null}
        </p>
      </div>
      <p className="text-sm text-stone-400">
        One guess a year. A right guess moves you up the line by a share of however many are
        waiting: {percent(predictions.worth.die_off_this_year)} for this year&rsquo;s,{" "}
        {percent(predictions.worth.era_advance_within_10)} for the longer one, up to{" "}
        {percent(predictions.foresight_cap)} in one wait. A guess changes nothing in the world.
        {atCap && " You hold all the foresight one wait can earn."}
      </p>

      {made ? (
        <p role="status" className="text-sm">
          Your guess for year {year}: {QUESTIONS[made.kind](predictions.window_years)}{" "}
          <span className="font-semibold">{answerText(made.answer)}.</span>{" "}
          <span className="text-stone-400">{outcome(made)}</span>
        </p>
      ) : (
        <div className="space-y-2">
          <div role="radiogroup" aria-label="What to guess at" className="space-y-1 text-sm">
            {KINDS.map((option) => (
              <label key={option} className="flex items-start gap-2">
                <input
                  type="radio"
                  name="prediction-kind"
                  className="mt-1"
                  checked={kind === option}
                  onChange={() => setKind(option)}
                />
                <span>{QUESTIONS[option](predictions.window_years)}</span>
              </label>
            ))}
          </div>
          <div className="flex gap-2">
            {[true, false].map((answer) => (
              <button
                key={String(answer)}
                type="button"
                disabled={submit.isPending}
                onClick={() => submit.mutate({ kind, answer })}
                className="min-w-20 rounded-md border border-stone-600 px-4 py-2 font-medium hover:border-stone-300 disabled:opacity-50"
              >
                {answerText(answer)}
              </button>
            ))}
          </div>
          {submit.isError && (
            <p role="alert" className="text-sm text-red-300">
              {submit.error.message}
            </p>
          )}
        </div>
      )}

      {predictions.past.length > 0 && (
        <ul aria-label="Earlier guesses" className="space-y-1 text-sm text-stone-300">
          {predictions.past.map((past) => (
            <li key={past.id}>
              Year {past.year}: {QUESTIONS[past.kind](predictions.window_years)}{" "}
              {answerText(past.answer)}. <span className="text-stone-400">{outcome(past)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
