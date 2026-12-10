import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SiteHeader } from "../../components/site-header";
import { QueueScreen } from "../../components/world/queue-screen";
import { hasLivingCharacter, requirePlayer } from "../../lib/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "The queue · Civilizations" };

/**
 * For players whose character is dead or not yet born. Signed-out visitors go
 * to sign-in, players with no lineage to the naming page, and the living home.
 */
export default async function QueuePage() {
  await requirePlayer();
  if (await hasLivingCharacter({ whenUnsure: false })) redirect("/home");

  return (
    <main className="mx-auto min-h-screen max-w-4xl px-4 py-6 sm:px-6 sm:py-10">
      <SiteHeader signedIn />
      <QueueScreen />
    </main>
  );
}
