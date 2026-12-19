"use client";

import { useEffect, useState } from "react";

/**
 * Choosing this year's move from the daily email.
 *
 * It asks the server where the turn stands, shows the moves the email offered
 * with the one that was tapped already picked, and submits on one press. The
 * player can change their mind here until the year closes.
 */

interface Choice {
  action_type: string;
  label: string;
  enabled: boolean;
  reason: string | null;
  food_note: string;
}

type Answer = "a" | "b";

/** The year's card, as the turn screen shows it. */
interface Situation {
  kind: "quiet" | "condition" | "dilemma";
  title: string | null;
  description: string | null;
  effects: string[];
  options: { a: string; b: string } | null;
}

interface Turn {
  year: number;
  lineage: string | null;
  action: { action_type: string; label: string; dilemma_answer?: Answer | null } | null;
  choices: Choice[];
  /** Missing from an older server. */
  situation?: Situation | null;
}

type State =
  | { kind: "loading" }
  | {
      kind: "ready";
      turn: Turn;
      picked: string | null;
      /** The answer picked for this year's dilemma, if there is one. */
      answer: Answer | null;
      busy: boolean;
      saved: boolean;
    }
  | { kind: "stopped"; title: string; message: string };

const FAILED = "Something went wrong. Try again in a moment, or open the game.";

async function post(
  token: string,
  action: string | null,
  answer: Answer | null = null,
): Promise<{ status: number; body: unknown }> {
  const response = await fetch("/api/email/turn", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(
      action
        ? { token, action_type: action, ...(answer ? { dilemma_answer: answer } : {}) }
        : { token },
    ),
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

/** What to say when the server will not take a move from this link. */
function stopped(status: number, body: unknown): State {
  const { code, message } = (body ?? {}) as { code?: string; message?: string };
  if (code === "YEAR_CLOSED") {
    return { kind: "stopped", title: "That year has ended", message: message ?? FAILED };
  }
  if (code === "NO_LIVING_CHARACTER") {
    return {
      kind: "stopped",
      title: "No move to make",
      message: "You have no living character this year. Open the game to see where you stand.",
    };
  }
  if (code === "YEAR_RESOLVING") {
    return {
      kind: "stopped",
      title: "The year is closing",
      message: "Moves for this year have closed. The next year opens shortly.",
    };
  }
  if (status === 404 || status === 400) {
    return {
      kind: "stopped",
      title: "This link does not work",
      message: "Use the buttons in your newest email, or open the game.",
    };
  }
  return { kind: "stopped", title: "That did not work", message: message ?? FAILED };
}

export function EmailTurn({ token, wanted }: { token: string; wanted: string | null }) {
  const [state, setState] = useState<State>({ kind: "loading" });

  // Only asks where the turn stands. Nothing is chosen until the button is pressed.
  useEffect(() => {
    let cancelled = false;
    post(token, null)
      .then(({ status, body }) => {
        if (cancelled) return;
        if (status !== 200) return setState(stopped(status, body));
        const turn = body as Turn;
        const offered = turn.choices.find(
          (choice) => choice.action_type === wanted && choice.enabled,
        );
        setState({
          kind: "ready",
          turn,
          picked: offered?.action_type ?? turn.action?.action_type ?? null,
          answer: turn.action?.dilemma_answer ?? null,
          busy: false,
          saved: false,
        });
      })
      .catch(() => {
        if (!cancelled) setState({ kind: "stopped", title: "That did not work", message: FAILED });
      });
    return () => {
      cancelled = true;
    };
  }, [token, wanted]);

  if (state.kind === "loading") {
    return <p className="text-stone-400">Loading your turn…</p>;
  }
  if (state.kind === "stopped") {
    return (
      <>
        <header className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight">{state.title}</h1>
          <p className="text-stone-300">{state.message}</p>
        </header>
        <a
          href="/world"
          className="w-full rounded-md bg-stone-100 px-3 py-2 text-center font-medium text-stone-900"
        >
          Open the game
        </a>
      </>
    );
  }

  const { turn, picked, answer, busy, saved } = state;
  const card = turn.situation?.title ? turn.situation : null;
  const dilemma = card?.kind === "dilemma" && card.options ? card.options : null;
  const savedAnswer = turn.action?.dilemma_answer ?? null;
  const choice = turn.choices.find((entry) => entry.action_type === picked) ?? null;
  const current = turn.action;

  async function submit() {
    if (!choice || state.kind !== "ready") return;
    setState({ ...state, busy: true });
    try {
      const { status, body } = await post(token, choice.action_type, dilemma ? answer : null);
      if (status !== 200) return setState(stopped(status, body));
      const result = body as { action: Turn["action"]; choices: Choice[] };
      setState({
        kind: "ready",
        turn: { ...turn, action: result.action, choices: result.choices ?? turn.choices },
        picked: choice.action_type,
        answer: result.action?.dilemma_answer ?? answer,
        busy: false,
        saved: true,
      });
    } catch {
      setState({ kind: "stopped", title: "That did not work", message: FAILED });
    }
  }

  return (
    <>
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Your move for year {turn.year}</h1>
        <p className="text-stone-400">{turn.lineage ?? "Civilizations"}</p>
      </header>

      {saved && current ? (
        <p
          role="status"
          className="rounded-md border border-emerald-800 bg-emerald-950/40 p-3 text-emerald-200"
        >
          {current.label} is your move for year {turn.year}
          {dilemma && savedAnswer ? `, and your answer is "${dilemma[savedAnswer]}"` : ""}. You can
          change {dilemma ? "either" : "it"} until the year closes.
        </p>
      ) : current ? (
        <p className="text-stone-300">
          You have already chosen {current.label}. You can change it until the year closes.
        </p>
      ) : (
        <p className="text-stone-300">Pick a move and submit it. Nothing is chosen until you do.</p>
      )}

      {card && (
        <section
          aria-label={
            card.kind === "dilemma"
              ? "This year's dilemma"
              : card.kind === "condition"
                ? "This year's condition"
                : "This year"
          }
          className="space-y-2 rounded-md border border-stone-700 p-3"
        >
          <p className="text-xs tracking-wide text-stone-400 uppercase">
            {card.kind === "dilemma"
              ? "This year's dilemma"
              : card.kind === "condition"
                ? "This year's condition"
                : "No special conditions"}
          </p>
          <h2 className="text-lg font-semibold">{card.title}</h2>
          {card.description && <p className="text-stone-300">{card.description}</p>}
          {card.effects.length > 0 && (
            <ul aria-label="What this changes" className="space-y-1 text-sm text-amber-200">
              {card.effects.map((effect) => (
                <li key={effect}>{effect}</li>
              ))}
            </ul>
          )}
          {dilemma && (
            <fieldset className="space-y-2" disabled={busy}>
              <legend className="text-xs text-stone-400">
                Your answer is saved with your move. Nobody sees how you answered. You do not have
                to answer.
              </legend>
              {(["a", "b"] as const).map((side) => (
                <label
                  key={side}
                  className={`flex cursor-pointer items-center gap-2 rounded-md border p-3 ${
                    answer === side ? "border-stone-100" : "border-stone-700"
                  }`}
                >
                  <input
                    type="radio"
                    name="dilemma"
                    value={side}
                    checked={answer === side}
                    onChange={() => setState({ ...state, answer: side, saved: false })}
                  />
                  <span className="font-medium">{dilemma[side]}</span>
                </label>
              ))}
            </fieldset>
          )}
        </section>
      )}

      <fieldset className="space-y-2" disabled={busy}>
        <legend className="sr-only">Moves</legend>
        {turn.choices.map((entry) => (
          <label
            key={entry.action_type}
            className={`block rounded-md border p-3 ${
              entry.action_type === picked ? "border-stone-100" : "border-stone-700"
            } ${entry.enabled ? "cursor-pointer" : "opacity-50"}`}
          >
            <span className="flex items-center gap-2">
              <input
                type="radio"
                name="move"
                value={entry.action_type}
                aria-label={entry.label}
                aria-describedby={`move-${entry.action_type}-note`}
                checked={entry.action_type === picked}
                disabled={!entry.enabled}
                onChange={() => setState({ ...state, picked: entry.action_type, saved: false })}
              />
              <span className="font-medium">{entry.label}</span>
            </span>
            <span
              id={`move-${entry.action_type}-note`}
              className="mt-1 block text-xs text-stone-400"
            >
              {entry.enabled ? entry.food_note : `Not available: ${entry.reason}.`}
            </span>
          </label>
        ))}
      </fieldset>

      <button
        type="button"
        onClick={submit}
        disabled={
          !choice ||
          busy ||
          (saved && current?.action_type === picked && (!dilemma || savedAnswer === answer))
        }
        className="w-full rounded-md bg-stone-100 px-3 py-2 font-medium text-stone-900 disabled:opacity-50"
      >
        {busy
          ? "Submitting…"
          : choice
            ? `Submit ${choice.label}${dilemma && answer ? " and your answer" : ""}`
            : "Pick a move"}
      </button>
      <a href="/world" className="text-center text-sm text-stone-400 underline">
        Open the game to learn a skill or see more
      </a>
    </>
  );
}
