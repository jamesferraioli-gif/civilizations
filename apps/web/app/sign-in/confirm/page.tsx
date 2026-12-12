import { AUTH } from "@civ/config";
import type { Metadata } from "next";
import { cookies } from "next/headers";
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
 *
 * On a phone, tapping the link often opens the email app's own browser, not the
 * one the player uses. Signing in there would be forgotten the moment they
 * leave, and they would seem to be signed out every time. So when this browser
 * is not the one that asked for the email, the page says so first.
 */
export default async function ConfirmSignInPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  if (!token) redirect("/sign-in?error=expired");
  const askedHere = (await cookies()).has(AUTH.startedCookie);

  const form = (label: string, primary: boolean) => (
    <form method="get" action="/api/auth/callback">
      <input type="hidden" name="token" value={token} />
      <button
        type="submit"
        className={
          primary
            ? "w-full rounded-md bg-stone-100 px-3 py-2 font-medium text-stone-900"
            : "w-full rounded-md border border-stone-700 px-3 py-2 text-stone-200"
        }
      >
        {label}
      </button>
    </form>
  );

  if (askedHere) {
    return (
      <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-6 px-6 py-16">
        <header className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight">Finish signing in</h1>
          <p className="text-stone-400">Press the button to sign in to Civilizations.</p>
        </header>
        {form("Sign in", true)}
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-6 px-6 py-16">
      <header className="space-y-3">
        <h1 className="text-3xl font-semibold tracking-tight">Type the code instead</h1>
        <p className="text-stone-300">
          This link opened in a different browser from the one where you asked to sign in. Often
          that is your email app&rsquo;s own browser, which forgets you as soon as you leave it.
        </p>
        <p className="text-stone-300">
          Go back to Civilizations where you asked, and type the{" "}
          <strong>{AUTH.codeDigits}-digit code</strong> from the email. You will stay signed in
          there.
        </p>
      </header>
      <div className="space-y-2">
        {form("Sign in here instead", false)}
        <p className="text-center text-xs text-stone-500">
          Only if you mean to play in this browser.
        </p>
      </div>
    </main>
  );
}
