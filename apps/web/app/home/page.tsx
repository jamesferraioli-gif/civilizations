import { redirect } from "next/navigation";
import { hasLivingCharacter, requirePlayer } from "../../lib/api";

export const dynamic = "force-dynamic";

/**
 * The turn is a window in the world view now. Sign-in links and bookmarks that
 * still point here land there: on the turn for the living, the line for others.
 */
export default async function PlayerHomePage() {
  await requirePlayer();
  redirect((await hasLivingCharacter()) ? "/world?panel=turn" : "/world?panel=queue");
}
