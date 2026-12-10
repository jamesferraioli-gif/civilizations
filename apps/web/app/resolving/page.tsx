import type { Metadata } from "next";
import { ResolvingScreen } from "../../components/world/resolving-screen";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "The year is resolving · Civilizations" };

/** The holding screen between the deadline and the new year. Open to everyone. */
export default async function ResolvingPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center px-4 py-10 sm:px-6">
      <ResolvingScreen next={next ?? null} />
    </main>
  );
}
