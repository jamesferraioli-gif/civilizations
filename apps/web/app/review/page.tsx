import { redirect } from "next/navigation";
import { requirePlayer } from "../../lib/api";

export const dynamic = "force-dynamic";

/** The year in review is a window in the world view now. A year asked for is kept. */
export default async function ReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  await requirePlayer();
  const { year } = await searchParams;
  const wanted = year && /^[1-9][0-9]{0,8}$/.test(year) ? `&year=${year}` : "";
  redirect(`/world?panel=review${wanted}`);
}
