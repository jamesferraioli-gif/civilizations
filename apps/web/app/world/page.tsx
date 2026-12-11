import { loadWebEnv } from "@civ/config";
import type { Metadata } from "next";
import { QueryProvider } from "../../components/query-provider";
import { SiteHeader } from "../../components/site-header";
import { WorldView } from "../../components/worldview/ui/world-view";
import { getMe } from "../../lib/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "The world · Civilizations" };

/** The world in 3D. Open to everyone: spectators, the queued and the living see the same. */
export default async function WorldPage() {
  const me = await getMe();
  return (
    <main className="mx-auto min-h-screen max-w-[1500px] px-4 py-6 sm:px-6">
      <SiteHeader signedIn={!!me} />
      <QueryProvider>
        <WorldView
          worldId={null}
          basePath="/world"
          allowDebug={loadWebEnv().appEnv !== "production"}
        />
      </QueryProvider>
    </main>
  );
}
