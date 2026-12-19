import { redirect } from "next/navigation";
import { from2D } from "../../../lib/old-2d";

type Query = Promise<Record<string, string | string[] | undefined>>;

/** The 2D view is gone. Old links and bookmarks land on the world. */
export default async function World2DPage({ searchParams }: { searchParams: Query }) {
  redirect(from2D("/world", await searchParams));
}
