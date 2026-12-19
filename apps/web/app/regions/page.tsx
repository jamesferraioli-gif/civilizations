import { redirect } from "next/navigation";

/**
 * The regions are a window in the world view. This address lands there with
 * the window open.
 */
export default function RegionsPage() {
  redirect("/world?panel=regions");
}
