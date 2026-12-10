import Link from "next/link";

/** Shown for any address that is not a page. */
export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-6 py-16 text-center">
      <p className="text-sm text-stone-500">404</p>
      <h1 className="text-3xl font-semibold tracking-tight">Nothing here</h1>
      <p className="text-stone-400">
        This page does not exist. It may have been moved, or the address may be mistyped.
      </p>
      <div className="flex flex-wrap justify-center gap-3">
        <Link href="/" className="rounded-md bg-stone-100 px-4 py-2 font-medium text-stone-900">
          Front page
        </Link>
        <Link href="/dashboard" className="rounded-md border border-stone-700 px-4 py-2">
          Watch the world
        </Link>
      </div>
    </main>
  );
}
