import Link from "next/link";
import { SignOutButton } from "./sign-out-button";

/**
 * The bar at the top of every page: the name and who you are. There are no
 * tabs: everything in the game opens as a window over the world.
 */
export function SiteHeader({ signedIn }: { signedIn: boolean }) {
  return (
    <header className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <Link href="/world" className="text-xl font-semibold tracking-tight">
        Civilizations
      </Link>
      <nav aria-label="Main" className="flex items-center gap-4 text-sm text-stone-300">
        {signedIn ? (
          <SignOutButton />
        ) : (
          <Link
            href="/sign-in"
            className="rounded-md border border-stone-700 px-3 py-2 hover:border-stone-400"
          >
            Sign in
          </Link>
        )}
      </nav>
    </header>
  );
}
