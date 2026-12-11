import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { QueryProvider } from "../../../components/query-provider";
import { SiteHeader } from "../../../components/site-header";
import { WorldView } from "../../../components/worldview/ui/world-view";
import { getMe } from "../../../lib/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "A past world · Civilizations" };

/** Any world by its id, ended ones included: the timeline replays it from year 1 to its last. */
export default async function PastWorldPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id < 1) notFound();
  const me = await getMe();
  return (
    <main className="mx-auto min-h-screen max-w-[1500px] px-4 py-6 sm:px-6">
      <SiteHeader signedIn={!!me} />
      <QueryProvider>
        <WorldView worldId={id} basePath={`/worlds/${id}`} allowDebug={false} />
      </QueryProvider>
    </main>
  );
}
