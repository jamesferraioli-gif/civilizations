import Link from "next/link";
import { SignOutButton } from "./sign-out-button";

/** The bar at the top of every page: the name, where you can go, and who you are. */
export function SiteHeader({ signedIn }: { signedIn: boolean }) {
  const links: [string, string][] = signedIn
    ? [
        ["/home", "Your turn"],
        ["/world", "World"],
        ["/dashboard", "Dashboard"],
        ["/review", "Last year"],
      ]
    : [
        ["/world", "World"],
        ["/dashboard", "Dashboard"],
      ];

  return (
    <header className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <Link href="/" className="text-xl font-semibold tracking-tight">
        Civilizations
      </Link>
      <nav aria-label="Main" className="flex items-center gap-4 text-sm text-stone-300">
        {links.map(([href, label]) => (
          <Link key={href} href={href} className="underline-offset-4 hover:underline">
            {label}
          </Link>
        ))}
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
