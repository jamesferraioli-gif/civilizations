"use client";

import { AUTH } from "@civ/config";
import { type FormEvent, useEffect, useState } from "react";

type State =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "sent"; email: string }
  | { kind: "error"; message: string };

type CodeState = { kind: "idle" } | { kind: "checking" } | { kind: "error"; message: string };

const FAILED = "Something went wrong. Try again in a moment.";

/**
 * Remembers, for this tab, that a code was sent and to whom. On a phone, going
 * to the email app and back can reload the page; without this the code box
 * would be gone and the player would be asked for their email again.
 */
const PENDING_KEY = "civ_signin_pending";

function savePending(email: string) {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ email, at: Date.now() }));
  } catch {
    // Private browsing can refuse storage; the form still works without it.
  }
}

function clearPending() {
  try {
    sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // As above.
  }
}

/** The email a code was sent to in this tab, while that code can still work. */
export function readPending(now = Date.now()): string | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? "null") as {
      email?: unknown;
      at?: unknown;
    } | null;
    if (!saved || typeof saved.email !== "string" || typeof saved.at !== "number") return null;
    if (now - saved.at > AUTH.magicLinkTtlMinutes * 60_000) return null;
    return saved.email;
  } catch {
    return null;
  }
}
const OFFLINE = "Could not reach the server. Check your connection.";

async function messageOf(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { message?: string } | null;
  return body?.message ?? FAILED;
}

/**
 * After the email is sent: type the code from it. Signing in here, rather than
 * through the link, keeps a phone player in the browser they use, which then
 * remembers them for weeks.
 */
function CodeForm({ email, onStartOver }: { email: string; onStartOver: () => void }) {
  const [code, setCode] = useState("");
  const [state, setState] = useState<CodeState>({ kind: "idle" });

  async function submit(event: FormEvent) {
    event.preventDefault();
    setState({ kind: "checking" });
    try {
      const response = await fetch("/api/auth/code", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, code }),
      });
      if (response.ok) {
        const { next } = (await response.json()) as { next: string };
        clearPending();
        window.location.assign(next);
        return;
      }
      setState({ kind: "error", message: await messageOf(response) });
    } catch {
      setState({ kind: "error", message: OFFLINE });
    }
  }

  return (
    <div className="space-y-4">
      <div role="status" className="rounded-lg border border-stone-800 p-5 text-sm">
        <p className="font-medium">Check your email.</p>
        <p className="mt-1 text-stone-400">
          If {email} can receive mail, a sign-in code is on its way. Type it below. It works once
          and expires in {AUTH.magicLinkTtlMinutes} minutes.
        </p>
      </div>
      <form onSubmit={submit} className="space-y-3">
        <label htmlFor="code" className="block text-sm text-stone-400">
          Sign-in code
        </label>
        <input
          id="code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9 ]*"
          maxLength={AUTH.codeDigits + 2}
          required
          value={code}
          onChange={(event) => setCode(event.target.value)}
          className="w-full rounded-md border border-stone-700 bg-stone-900 px-3 py-2 text-center text-2xl tracking-[0.4em] text-stone-100 outline-none focus:border-stone-400"
        />
        <button
          type="submit"
          disabled={state.kind === "checking"}
          className="w-full rounded-md bg-stone-100 px-3 py-2 font-medium text-stone-900 disabled:opacity-60"
        >
          {state.kind === "checking" ? "Checking…" : "Sign in"}
        </button>
        {state.kind === "error" && (
          <p role="alert" className="text-sm text-red-400">
            {state.message}
          </p>
        )}
      </form>
      <p className="text-sm text-stone-500">
        On a phone, type the code here rather than tapping the email&rsquo;s button: the button can
        open a different browser, which will not keep you signed in.{" "}
        <button type="button" onClick={onStartOver} className="underline underline-offset-4">
          Use a different email
        </button>
      </p>
    </div>
  );
}

export function SignInForm() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<State>({ kind: "idle" });

  // Back from the email app: carry on where the player left off.
  useEffect(() => {
    const pending = readPending();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restoring from storage once, after load
    if (pending) setState({ kind: "sent", email: pending });
  }, []);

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
        savePending(email);
        setState({ kind: "sent", email });
        return;
      }
      setState({ kind: "error", message: await messageOf(response) });
    } catch {
      setState({ kind: "error", message: OFFLINE });
    }
  }

  if (state.kind === "sent") {
    return (
      <CodeForm
        email={state.email}
        onStartOver={() => {
          clearPending();
          setState({ kind: "idle" });
        }}
      />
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
        {state.kind === "sending" ? "Sending…" : "Email me a sign-in code"}
      </button>
      {state.kind === "error" && (
        <p role="alert" className="text-sm text-red-400">
          {state.message}
        </p>
      )}
    </form>
  );
}
