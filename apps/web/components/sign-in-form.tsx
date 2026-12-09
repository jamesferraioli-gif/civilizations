"use client";

import { type FormEvent, useState } from "react";

type State =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "sent"; email: string }
  | { kind: "error"; message: string };

export function SignInForm() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<State>({ kind: "idle" });

  async function submit(event: FormEvent) {
    event.preventDefault();
    setState({ kind: "sending" });
    try {
      const response = await fetch("/api/auth/magic-link", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (response.ok) {
        setState({ kind: "sent", email });
        return;
      }
      const body = (await response.json().catch(() => null)) as { message?: string } | null;
      setState({
        kind: "error",
        message: body?.message ?? "Something went wrong. Try again in a moment.",
      });
    } catch {
      setState({ kind: "error", message: "Could not reach the server. Check your connection." });
    }
  }

  if (state.kind === "sent") {
    return (
      <div role="status" className="rounded-lg border border-stone-800 p-5 text-sm">
        <p className="font-medium">Check your email.</p>
        <p className="mt-1 text-stone-400">
          If {state.email} can receive mail, a sign-in link is on its way. It works once and expires
          in 15 minutes.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <label htmlFor="email" className="block text-sm text-stone-400">
        Email address
      </label>
      <input
        id="email"
        name="email"
        type="email"
        required
        autoComplete="email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        className="w-full rounded-md border border-stone-700 bg-stone-900 px-3 py-2 text-stone-100 outline-none focus:border-stone-400"
      />
      <button
        type="submit"
        disabled={state.kind === "sending"}
        className="w-full rounded-md bg-stone-100 px-3 py-2 font-medium text-stone-900 disabled:opacity-60"
      >
        {state.kind === "sending" ? "Sending…" : "Email me a sign-in link"}
      </button>
      {state.kind === "error" && (
        <p role="alert" className="text-sm text-red-400">
          {state.message}
        </p>
      )}
    </form>
  );
}
