import type { Metadata } from "next";
import { SignOutButton } from "../../components/sign-out-button";
import { requirePlayer } from "../../lib/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Home · Civilizations" };

// Placeholder. The player's home screen replaces the body of this page.
export default async function PlayerHomePage() {
  const me = await requirePlayer();

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-6 px-6 py-16">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Home</h1>
        <p className="text-stone-400">
          The <span className="text-amber-200">{me.lineage.name}</span> lineage. Signed in as{" "}
          <span className="font-mono text-stone-200">{me.email}</span>.
        </p>
      </header>
      <p className="rounded-lg border border-stone-800 p-5 text-sm text-stone-400">
        Your turn screen arrives with a later part of the build.
      </p>
      <div>
        <SignOutButton />
      </div>
    </main>
  );
}
