import { LandingView } from "../components/world/landing-view";
import { getDashboard, getMe } from "../lib/api";

// Rendered per request: the page shows the live year and population.
export const dynamic = "force-dynamic";

/** The public front page. Open to everyone, signed in or not. */
export default async function LandingPage() {
  const [world, me] = await Promise.all([getDashboard(), getMe()]);
  return (
    <main className="mx-auto min-h-screen max-w-4xl px-4 py-10 sm:px-6 sm:py-16">
      <LandingView
        world={world}
        player={me ? { email: me.email, hasLineage: me.hasLineage } : null}
      />
    </main>
  );
}
