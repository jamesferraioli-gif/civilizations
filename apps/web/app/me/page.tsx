import { redirect } from "next/navigation";
import { requirePlayer } from "../../lib/api";

export const dynamic = "force-dynamic";

/** The player's own lineage is a window in the world view. */
export default async function MePage() {
  await requirePlayer();
  redirect("/world?panel=profile");
}
