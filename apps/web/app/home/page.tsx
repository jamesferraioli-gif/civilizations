import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SignOutButton } from "../../components/sign-out-button";
import { TurnScreen } from "../../components/turn/turn-screen";
import { hasLivingCharacter, requirePlayer } from "../../lib/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your turn · Civilizations" };

/**
 * The player's home. Signed-out visitors go to sign-in, players with no lineage
 * to the naming page, and players with no living character to the queue.
 */
export default async function PlayerHomePage() {
  const player = await requirePlayer();
  if (!(await hasLivingCharacter())) redirect("/queue");

  return (
    <main className="mx-auto min-h-screen max-w-4xl px-4 py-6 sm:px-6 sm:py-10">
      <header className="mb-6 flex items-center justify-between gap-4">
        <h1 className="text-xl font-semibold tracking-tight">Civilizations</h1>
        <div className="flex min-w-0 items-center gap-3 text-sm text-stone-500">
          <span className="hidden truncate sm:inline">{player.email}</span>
          <SignOutButton />
        </div>
      </header>
      <TurnScreen />
    </main>
  );
}
