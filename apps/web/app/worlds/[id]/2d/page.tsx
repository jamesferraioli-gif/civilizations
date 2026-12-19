import { redirect } from "next/navigation";
import { from2D } from "../../../../lib/old-2d";

type Query = Promise<Record<string, string | string[] | undefined>>;

/** The 2D view is gone. Old links and bookmarks land on that world. */
export default async function PastWorld2DPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Query;
}) {
  const { id } = await params;
  redirect(from2D(/^\d+$/.test(id) ? `/worlds/${id}` : "/world", await searchParams));
}
