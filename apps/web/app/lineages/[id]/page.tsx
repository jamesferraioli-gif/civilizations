import { notFound, redirect } from "next/navigation";

/** A lineage's public card is a window in the world view. This address opens it there. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,12}$/.test(id)) notFound();
  redirect(`/world?lineage=${id}`);
}
