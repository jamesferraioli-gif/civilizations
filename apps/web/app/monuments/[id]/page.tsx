import { notFound, redirect } from "next/navigation";

/** A monument is shown in the chronicle, a window in the world view. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,12}$/.test(id)) notFound();
  redirect(`/world?panel=chronicle&monument=${id}`);
}
