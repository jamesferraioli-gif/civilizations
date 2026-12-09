import type { Metadata } from "next";
import { SignOutButton } from "../../components/sign-out-button";
import { requirePlayer } from "../../lib/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "The queue · Civilizations" };

// Placeholder. The queue screen (place in line, projected birth year) replaces the
// body of this page in the births and rebirth queue part.
export default async function QueuePage() {
  const player = await requirePlayer();

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-6 px-6 py-16">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">
          The <span className="text-amber-200">{player.lineage.name}</span> lineage is waiting to be
          born
        </h1>
        <p className="text-stone-400">
          You are in the queue for the current world. Players are born in the order they joined.
        </p>
      </header>
      <p className="rounded-lg border border-stone-800 p-5 text-sm text-stone-400">
        Your place in line and the year you can expect to be born arrive with a later part of the
        build.
      </p>
      <footer className="flex items-center justify-between gap-4 text-sm text-stone-500">
        <span>
          Signed in as <span className="font-mono text-stone-300">{player.email}</span>
        </span>
        <SignOutButton />
      </footer>
    </main>
  );
}
