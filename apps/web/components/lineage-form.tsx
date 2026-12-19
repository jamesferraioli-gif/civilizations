"use client";

import {
  LINEAGE_NAME_MAX,
  LINEAGE_NAME_MESSAGES,
  LINEAGE_NAME_MIN,
  type LineageNameRule,
  lineageNameProblems,
  normaliseLineageName,
} from "@civ/config/lineage-name";
import { MINIMUM_AGE } from "@civ/config/age";
import { type FormEvent, useState } from "react";

type Status =
  { kind: "idle" } | { kind: "pending" } | { kind: "error"; message: string; taken?: boolean };

/** The rules shown under the field, each ticked or not as the player types. */
const HINTS: { rule: LineageNameRule; label: string }[] = [
  { rule: "too_short", label: `At least ${LINEAGE_NAME_MIN} characters` },
  { rule: "too_long", label: `At most ${LINEAGE_NAME_MAX} characters` },
  { rule: "invalid_characters", label: "Only letters, digits, spaces, apostrophes and hyphens" },
  { rule: "needs_letter", label: "At least one letter" },
];

export function LineageForm({
  onNamed = () => window.location.assign("/queue"),
}: {
  /** Called once the lineage exists. By default, goes to the queue. */
  onNamed?: () => void;
}) {
  const [name, setName] = useState("");
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  const tidied = normaliseLineageName(name);
  const problems = lineageNameProblems(name);
  const touched = name.length > 0;
  const pending = status.kind === "pending";

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    const [problem] = problems;
    if (problem) {
      setStatus({ kind: "error", message: LINEAGE_NAME_MESSAGES[problem] });
      return;
    }
    if (!ageConfirmed) {
      setStatus({
        kind: "error",
        message: `Tick the box to confirm you are ${MINIMUM_AGE} or older and accept the terms.`,
      });
      return;
    }

    setStatus({ kind: "pending" });
    try {
      const response = await fetch("/api/lineage", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, ageConfirmed: true }),
      });
      if (response.status === 201) {
        onNamed();
        return;
      }
      const body = (await response.json().catch(() => null)) as {
        code?: string;
        message?: string;
      } | null;
      if (response.status === 401) {
        setStatus({ kind: "error", message: "Your sign-in has expired. Sign in again." });
      } else if (body?.code === "LINEAGE_ALREADY_NAMED") {
        // Named already, perhaps in another tab. Nothing left to do here.
        onNamed();
      } else {
        setStatus({
          kind: "error",
          message: body?.message ?? "Something went wrong. Try again in a moment.",
          taken: body?.code === "LINEAGE_NAME_TAKEN",
        });
      }
    } catch {
      setStatus({ kind: "error", message: "Could not reach the server. Check your connection." });
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <div className="space-y-2">
        <label htmlFor="lineage-name" className="block text-sm text-stone-400">
          Lineage name
        </label>
        <input
          id="lineage-name"
          name="name"
          type="text"
          autoComplete="off"
          autoCapitalize="words"
          spellCheck={false}
          maxLength={LINEAGE_NAME_MAX * 2}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            if (status.kind === "error") setStatus({ kind: "idle" });
          }}
          aria-describedby="lineage-name-rules lineage-name-error"
          aria-invalid={status.kind === "error" || (touched && problems.length > 0)}
          className="w-full rounded-md border border-stone-700 bg-stone-900 px-3 py-2 text-lg text-stone-100 outline-none focus:border-stone-400"
        />
        <ul id="lineage-name-rules" className="space-y-1 text-sm">
          {HINTS.map(({ rule, label }) => {
            const state = !touched ? "waiting" : problems.includes(rule) ? "failed" : "met";
            return (
              <li
                key={rule}
                data-rule={rule}
                data-state={state}
                className={
                  state === "failed"
                    ? "text-red-400"
                    : state === "met"
                      ? "text-emerald-400"
                      : "text-stone-500"
                }
              >
                <span aria-hidden="true">
                  {state === "met" ? "✓" : state === "failed" ? "✗" : "•"}
                </span>{" "}
                {label}
                <span className="sr-only">
                  {state === "met" ? " (met)" : state === "failed" ? " (not met)" : ""}
                </span>
              </li>
            );
          })}
        </ul>
        {touched && problems.length === 0 && tidied !== name && (
          <p className="text-sm text-stone-400">
            Will be saved as <span className="font-mono text-stone-200">{tidied}</span>
          </p>
        )}
      </div>

      <p className="rounded-md border border-amber-800 p-3 text-sm text-amber-200">
        This name is permanent. It cannot be changed later, and it is shown publicly in the
        chronicle. Do not use your real name, and keep it suitable for all ages.
      </p>

      <label className="flex items-start gap-3 text-sm text-stone-300">
        <input
          type="checkbox"
          checked={ageConfirmed}
          onChange={(event) => {
            setAgeConfirmed(event.target.checked);
            if (status.kind === "error") setStatus({ kind: "idle" });
          }}
          className="mt-1 h-4 w-4"
        />
        <span>
          I am {MINIMUM_AGE} or older, and I accept the{" "}
          <a
            href="/terms"
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-4"
          >
            terms
          </a>{" "}
          and{" "}
          <a
            href="/privacy"
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-4"
          >
            privacy policy
          </a>
          .
        </span>
      </label>

      <div id="lineage-name-error">
        {status.kind === "error" && (
          <p role="alert" className="text-sm text-red-400">
            {status.message}
            {status.taken ? ". Choose a different one." : ""}
          </p>
        )}
      </div>

      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-md bg-stone-100 px-3 py-2 font-medium text-stone-900 disabled:opacity-60"
      >
        {pending ? "Saving…" : "Name my lineage"}
      </button>
    </form>
  );
}
