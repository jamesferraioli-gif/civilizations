import { redirect } from "next/navigation";
import { requirePlayer } from "../../lib/api";

export const dynamic = "force-dynamic";

/** Skills are a window in the world view. */
export default async function SkillsPage() {
  await requirePlayer();
  redirect("/world?panel=skills");
}
