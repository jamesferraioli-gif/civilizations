import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DeleteAccount } from "../../../components/lineage/delete-account";
import { LineageForm } from "../../../components/lineage-form";
import { SignOutButton } from "../../../components/sign-out-button";
import { getMeOrThrow } from "../../../lib/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Name your lineage · Civilizations" };

/** The one-time screen where a new player names their lineage. */
export default async function NewLineagePage() {
  const me = await getMeOrThrow();
  if (!me) redirect("/sign-in");
  if (me.lineage) redirect("/queue");

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-6 px-6 py-16">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Name your lineage</h1>
        <p className="text-stone-400">
          Your characters will live and die, but your lineage carries on through every life and
          every world. This is the name the chronicle will remember you by.
        </p>
      </header>

      <LineageForm />

      <footer className="flex items-center justify-between gap-4 text-sm text-stone-500">
        <span>
          Signed in as <span className="font-mono text-stone-300">{me.email}</span>
        </span>
        <SignOutButton />
      </footer>
      {/* Someone who signed in and thought better of it can take their email address back out. */}
      <DeleteAccount />
    </main>
  );
}
