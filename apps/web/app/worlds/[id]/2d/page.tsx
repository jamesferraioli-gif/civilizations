import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { QueryProvider } from "../../../../components/query-provider";
import { SiteHeader } from "../../../../components/site-header";
import { World2D } from "../../../../components/worldview/ui/world-2d";
import { getMe } from "../../../../lib/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "A past world in 2D · Civilizations" };

export default async function PastWorld2DPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id < 1) notFound();
  const me = await getMe();
  return (
    <main className="mx-auto min-h-screen max-w-6xl px-4 py-6 sm:px-6">
      <SiteHeader signedIn={!!me} />
      <QueryProvider>
        <World2D worldId={id} basePath={`/worlds/${id}`} allowDebug={false} />
      </QueryProvider>
    </main>
  );
}
