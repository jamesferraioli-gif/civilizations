import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Confirm sign-in · Civilizations",
  // The address of this page holds the sign-in token. Never pass it to another site.
  referrer: "no-referrer",
  robots: { index: false },
};

/**
 * Where the emailed link lands. The link is only used up when the button is
 * pressed, so email software that opens links to scan them does not spend it.
 */
export default async function ConfirmSignInPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  if (!token) redirect("/sign-in?error=expired");

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-6 px-6 py-16">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Finish signing in</h1>
        <p className="text-stone-400">Press the button to sign in to Civilizations.</p>
      </header>
      <form method="get" action="/api/auth/callback">
        <input type="hidden" name="token" value={token} />
        <button
          type="submit"
          className="w-full rounded-md bg-stone-100 px-3 py-2 font-medium text-stone-900"
        >
          Sign in
        </button>
      </form>
    </main>
  );
}
