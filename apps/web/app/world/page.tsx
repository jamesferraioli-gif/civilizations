import { loadWebEnv } from "@civ/config";
import type { Metadata } from "next";
import { QueryProvider } from "../../components/query-provider";
import { SiteHeader } from "../../components/site-header";
import { WorldView } from "../../components/worldview/ui/world-view";
import { getMe, hasLivingCharacter } from "../../lib/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "The world · Civilizations" };

/** The world in 3D. Open to everyone: spectators, the queued and the living see the same. */
export default async function WorldPage() {
  const me = await getMe();
  // Which windows to offer: the turn for the living, the line for everyone else.
  const viewer = {
    signedIn: !!me,
    living: !!me?.hasLineage && (await hasLivingCharacter({ whenUnsure: true })),
    admin: me?.admin === true,
  };
  return (
    <main className="mx-auto min-h-screen max-w-[1500px] px-4 pb-20 pt-6 sm:px-6 sm:pb-6">
      <SiteHeader signedIn={!!me} />
      <QueryProvider>
        <WorldView
          worldId={null}
          allowDebug={loadWebEnv().appEnv !== "production"}
          viewer={viewer}
        />
      </QueryProvider>
    </main>
  );
}
