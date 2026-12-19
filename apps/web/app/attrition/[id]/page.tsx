import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AttritionView } from "../../../components/attrition/attrition-view";
import { getAttritionCalculation } from "../../../lib/api";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "How a die-off was worked out · Civilizations" };

/**
 * The published calculation of one die-off: what set it off, how big it was,
 * and how each thing a person can do weighed. Open to anyone.
 */
export default async function AttritionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const found = await getAttritionCalculation(id);
  if (found.status === "not_found") notFound();
  return (
    <main className="mx-auto min-h-screen max-w-2xl px-6 py-10">
      <p className="mb-6 text-sm">
        <Link href="/world" className="text-stone-400 underline underline-offset-4">
          Back to the world
        </Link>
      </p>
      {found.status === "ok" ? (
        <AttritionView calculation={found.calculation} />
      ) : (
        <p role="alert">The calculation could not be loaded. Try again in a moment.</p>
      )}
    </main>
  );
}
