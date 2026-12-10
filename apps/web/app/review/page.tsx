import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "../../components/site-header";
import { ReviewView } from "../../components/world/review-view";
import { getReview, requirePlayer } from "../../lib/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Year in review · Civilizations" };

/** A private summary of one resolved year: the player's own, never anyone else's. */
export default async function ReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  await requirePlayer();
  const { year } = await searchParams;
  const wanted = year && /^[1-9][0-9]{0,8}$/.test(year) ? Number(year) : null;
  const result = await getReview(wanted);

  return (
    <main className="mx-auto min-h-screen max-w-3xl px-4 py-6 sm:px-6 sm:py-10">
      <SiteHeader signedIn />
      {result.status === "ok" && <ReviewView review={result.review} />}
      {result.status === "none" && (
        <div className="space-y-3 py-10">
          <h1 className="text-3xl font-semibold tracking-tight">Year in review</h1>
          <p className="text-stone-400">
            {result.lastYear === null
              ? "No year has been resolved yet. Come back after the first deadline."
              : "That year has not been resolved."}
          </p>
          {result.lastYear !== null && (
            <Link href="/review" className="text-sm underline">
              See year {result.lastYear}
            </Link>
          )}
        </div>
      )}
      {result.status === "error" && (
        <div role="alert" className="space-y-3 py-10">
          <h1 className="text-3xl font-semibold tracking-tight">Year in review</h1>
          <p className="text-stone-400">The review could not be loaded. Try again in a moment.</p>
          <Link href="/review" className="text-sm underline">
            Try again
          </Link>
        </div>
      )}
    </main>
  );
}
