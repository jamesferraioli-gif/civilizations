"use client";

import { useState } from "react";

const PHRASE = "delete my account";

type State = "closed" | "open" | "pending" | "failed";

/**
 * Deletes the player's own account, after they type a phrase to show they mean
 * it. There is no undo, so nothing here happens on a single tap.
 */
export function DeleteAccount({
  onDeleted = () => window.location.assign("/"),
}: {
  /** Called once the account is gone. By default, goes to the front page. */
  onDeleted?: () => void;
}) {
  const [state, setState] = useState<State>("closed");
  const [typed, setTyped] = useState("");
  const matches = typed.trim().toLowerCase() === PHRASE;

  async function remove() {
    if (!matches || state === "pending") return;
    setState("pending");
    try {
      const response = await fetch("/api/me", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirm: PHRASE }),
      });
      // 401: the account, or the sign-in, is already gone.
      if (response.ok || response.status === 401) return onDeleted();
      setState("failed");
    } catch {
      setState("failed");
    }
  }

  if (state === "closed") {
    return (
      <button
        type="button"
        onClick={() => setState("open")}
        className="text-sm text-stone-400 underline underline-offset-4 hover:text-red-300"
      >
        Delete my account
      </button>
    );
  }

  return (
    <section
      aria-label="Delete my account"
      className="space-y-3 rounded-lg border border-red-900 bg-red-950/30 p-4 text-sm"
    >
      <h3 className="font-medium text-red-200">Delete my account</h3>
      <p className="text-stone-300">
        This cannot be undone. Your email address and lineage name are erased, your character leaves
        the world at once, and your lineage&rsquo;s record is gone. You can sign up again later, but
        you start from nothing.
      </p>
      <label className="block space-y-1">
        <span className="text-stone-400">
          Type <span className="font-mono text-stone-200">{PHRASE}</span> to confirm
        </span>
        <input
          type="text"
          value={typed}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          onChange={(event) => setTyped(event.target.value)}
          className="w-full rounded-md border border-stone-700 bg-stone-900 px-3 py-2 text-stone-100 outline-none focus:border-stone-400"
        />
      </label>
      {state === "failed" && (
        <p role="alert" className="text-red-300">
          That did not work. Nothing was deleted. Try again in a moment.
        </p>
      )}
      <div className="flex gap-3">
        <button
          type="button"
          onClick={remove}
          disabled={!matches || state === "pending"}
          className="rounded-md bg-red-700 px-3 py-2 font-medium text-white disabled:opacity-40"
        >
          {state === "pending" ? "Deleting…" : "Delete for good"}
        </button>
        <button
          type="button"
          onClick={() => {
            setState("closed");
            setTyped("");
          }}
          className="rounded-md border border-stone-600 px-3 py-2"
        >
          Keep my account
        </button>
      </div>
    </section>
  );
}
