import { redirect } from "next/navigation";

/** A window in the world view. This address lands there with the window open. */
export default function Page() {
  redirect("/world?panel=chronicle");
}
