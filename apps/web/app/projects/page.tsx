import { redirect } from "next/navigation";

/**
 * Shared projects are a window in the world view. This address lands there
 * with the window open.
 */
export default function ProjectsPage() {
  redirect("/world?panel=projects");
}
