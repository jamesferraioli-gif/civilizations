import { redirect } from "next/navigation";

/**
 * The dashboard is a window in the world view now. Old links and bookmarks land
 * there with the window open.
 */
export default function DashboardPage() {
  redirect("/world?panel=dashboard");
}
