import { loadWebEnv } from "@civ/config";
import type { Metadata } from "next";
import { QueryProvider } from "../../../components/query-provider";
import { SiteHeader } from "../../../components/site-header";
import { World2D } from "../../../components/worldview/ui/world-2d";
import { getMe, hasLivingCharacter } from "../../../lib/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "The world in 2D · Civilizations" };

/** The same world as lists, for accessibility and slow devices. Open to everyone. */
export default async function World2DPage() {
  const me = await getMe();
  // Which windows to offer: the turn for the living, the line for everyone else.
  const viewer = {
    signedIn: !!me,
    living: !!me?.hasLineage && (await hasLivingCharacter({ whenUnsure: true })),
  };
  return (
    <main className="mx-auto min-h-screen max-w-6xl px-4 py-6 sm:px-6">
      <SiteHeader signedIn={!!me} />
      <QueryProvider>
        <World2D
          worldId={null}
          basePath="/world"
          allowDebug={loadWebEnv().appEnv !== "production"}
          viewer={viewer}
        />
      </QueryProvider>
    </main>
  );
}
