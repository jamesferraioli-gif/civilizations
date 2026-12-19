import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SignInForm } from "../../components/sign-in-form";
import { getMe, getProviders } from "../../lib/api";
import { MINIMUM_AGE } from "../../lib/legal";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Sign in · Civilizations" };

const ERRORS: Record<string, string> = {
  expired: "That sign-in link has expired or was already used. Ask for a new one below.",
  failed: "Sign-in did not work. Try again.",
  session: "Your session has ended. Sign in again to continue.",
  google_unavailable: "Signing in with Google is not set up yet.",
};

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const me = await getMe();
  if (me) redirect(me.hasLineage ? "/home" : "/lineage/new");

  const { error } = await searchParams;
  const providers = await getProviders();
  const message = error ? (ERRORS[error] ?? ERRORS.failed) : null;

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-6 px-6 py-16">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Sign in</h1>
        <p className="text-stone-400">New here? Signing in creates your account.</p>
      </header>

      {message && (
        <p role="alert" className="rounded-md border border-amber-800 p-3 text-sm text-amber-200">
          {message}
        </p>
      )}

      {providers.google && (
        // A full page load on purpose: this goes to the API, then to Google.
        // eslint-disable-next-line @next/next/no-html-link-for-pages
        <a
          href="/api/auth/google"
          className="rounded-md border border-stone-700 px-3 py-2 text-center font-medium"
        >
          Continue with Google
        </a>
      )}

      {providers.email && <SignInForm />}

      {!providers.email && !providers.google && (
        <p className="rounded-md border border-stone-800 p-3 text-sm text-stone-400">
          Sign-in is not switched on for this site yet.
        </p>
      )}

      <p className="text-sm text-stone-400">
        Accounts are for adults aged {MINIMUM_AGE} or over. If your child wants to play, sign in
        with your own email address and play together. See our{" "}
        <Link href="/privacy" className="underline underline-offset-4">
          privacy policy
        </Link>{" "}
        and{" "}
        <Link href="/terms" className="underline underline-offset-4">
          terms
        </Link>
        .
      </p>

      <Link href="/" className="text-sm text-stone-400 underline">
        Back
      </Link>
    </main>
  );
}
