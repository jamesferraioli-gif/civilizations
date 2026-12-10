import type { Metadata } from "next";
import { SiteHeader } from "../../components/site-header";
import { DashboardScreen } from "../../components/world/dashboard-screen";
import { getMe } from "../../lib/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "The world · Civilizations" };

/** The public dashboard. Spectators and players see the same totals. */
export default async function DashboardPage() {
  const me = await getMe();
  return (
    <main className="mx-auto min-h-screen max-w-4xl px-4 py-6 sm:px-6 sm:py-10">
      <SiteHeader signedIn={!!me} />
      <DashboardScreen />
    </main>
  );
}
