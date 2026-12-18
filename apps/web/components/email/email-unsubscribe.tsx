"use client";

import { useState } from "react";

type State = "asking" | "busy" | "off" | "on" | "failed";

/** Turns the daily email off, or back on, with the token from an email. No sign-in. */
export function EmailUnsubscribe({ token }: { token: string }) {
  const [state, setState] = useState<State>("asking");

  async function change(subscribe: boolean) {
    setState("busy");
    try {
      const response = await fetch(`/api/email/${subscribe ? "resubscribe" : "unsubscribe"}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token }),
      });
      setState(response.ok ? (subscribe ? "on" : "off") : "failed");
    } catch {
      setState("failed");
    }
  }

  const button = (label: string, subscribe: boolean, primary: boolean) => (
    <button
      type="button"
      onClick={() => change(subscribe)}
      disabled={state === "busy"}
      className={
        primary
          ? "w-full rounded-md bg-stone-100 px-3 py-2 font-medium text-stone-900 disabled:opacity-50"
          : "w-full rounded-md border border-stone-700 px-3 py-2 text-stone-200 disabled:opacity-50"
      }
    >
      {label}
    </button>
  );

  if (state === "off") {
    return (
      <>
        <header className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight">Daily emails are off</h1>
          <p role="status" className="text-stone-300">
            You will not be sent another. Your place in the game is unchanged, and a missed turn
            still counts as missed.
          </p>
        </header>
        {button("Turn them back on", true, false)}
      </>
    );
  }
  if (state === "on") {
    return (
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Daily emails are on</h1>
        <p role="status" className="text-stone-300">
          You will get one each time a year opens.
        </p>
      </header>
    );
  }
  return (
    <>
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Stop the daily email?</h1>
        <p className="text-stone-300">
          It tells you what happened last year and lets you make your move. You can turn it back on
          at any time from your lineage&rsquo;s window in the game.
        </p>
        {state === "failed" && (
          <p role="alert" className="text-red-300">
            That did not work. This link may be too old: use the one in your newest email.
          </p>
        )}
      </header>
      {button(state === "busy" ? "Stopping…" : "Stop these emails", false, true)}
    </>
  );
}
