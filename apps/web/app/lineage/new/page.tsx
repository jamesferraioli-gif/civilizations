import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SignOutButton } from "../../../components/sign-out-button";
import { getMe } from "../../../lib/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Name your lineage · Civilizations" };

// Placeholder. The lineage naming flow replaces the body of this page.
export default async function NewLineagePage() {
  const me = await getMe();
  if (!me) redirect("/sign-in");
  if (me.hasLineage) redirect("/home");

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-6 px-6 py-16">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Name your lineage</h1>
        <p className="text-stone-400">
          Signed in as <span className="font-mono text-stone-200">{me.email}</span>.
        </p>
      </header>
      <p className="rounded-lg border border-stone-800 p-5 text-sm text-stone-400">
        Naming a lineage arrives with the next part of the build. Your account is ready.
      </p>
      <div>
        <SignOutButton />
      </div>
    </main>
  );
}
