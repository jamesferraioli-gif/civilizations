import { redirect } from "next/navigation";
import { requirePlayer } from "../../lib/api";

export const dynamic = "force-dynamic";

/** The line to be born is a window in the world view now. */
export default async function QueuePage() {
  await requirePlayer();
  redirect("/world?panel=queue");
}
