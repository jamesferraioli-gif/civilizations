import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SiteHeader } from "../../components/site-header";
import { TurnScreen } from "../../components/turn/turn-screen";
import { hasLivingCharacter, requirePlayer } from "../../lib/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your turn · Civilizations" };

/**
 * The player's home. Signed-out visitors go to sign-in, players with no lineage
 * to the naming page, and players with no living character to the queue.
 */
export default async function PlayerHomePage() {
  await requirePlayer();
  if (!(await hasLivingCharacter())) redirect("/queue");

  return (
    <main className="mx-auto min-h-screen max-w-4xl px-4 py-6 sm:px-6 sm:py-10">
      <SiteHeader signedIn />
      <TurnScreen />
    </main>
  );
}
