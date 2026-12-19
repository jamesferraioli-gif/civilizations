import Link from "next/link";
import type { ReactNode } from "react";

/** The frame the privacy and terms pages share: a title, the date, and plain sections. */
export function LegalPage({
  title,
  updated,
  children,
}: {
  title: string;
  updated: string;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto min-h-screen max-w-2xl px-6 py-12">
      <p className="mb-8 text-sm">
        <Link href="/" className="text-stone-400 underline underline-offset-4">
          Civilizations
        </Link>
      </p>
      <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-2 text-sm text-stone-400">Last updated {updated}</p>
      <div className="mt-8 space-y-8 text-stone-200">{children}</div>
    </main>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-xl font-semibold text-stone-100">{title}</h2>
      <div className="space-y-3 leading-relaxed [&_a]:underline [&_a]:underline-offset-4 [&_li]:ml-5 [&_li]:list-disc [&_ul]:space-y-1">
        {children}
      </div>
    </section>
  );
}

/** "Write to x@y" with a link, or how to reach us when no address is set. */
export function Contact({ email }: { email: string | null }) {
  return email ? (
    <>
      write to <a href={`mailto:${email}`}>{email}</a>
    </>
  ) : (
    <>reply to any email the game has sent you</>
  );
}

/** The links to both pages, for the foot of every page. */
export function LegalLinks() {
  return (
    <footer className="mx-auto max-w-4xl px-4 pb-6 pt-10 text-center text-xs text-stone-500 sm:px-6">
      <nav aria-label="Legal" className="flex justify-center gap-4">
        <Link href="/privacy" className="hover:text-stone-300">
          Privacy
        </Link>
        <Link href="/terms" className="hover:text-stone-300">
          Terms
        </Link>
      </nav>
    </footer>
  );
}
