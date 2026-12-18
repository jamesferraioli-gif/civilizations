import type { Metadata } from "next";
import { EmailTurn } from "../../../components/email/email-turn";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Your move · Civilizations",
  // The address of this page holds the email's token. Never pass it to another site.
  referrer: "no-referrer",
  robots: { index: false },
};

/**
 * Where a button in the daily email lands. No sign-in: the token in the link
 * is enough to choose this one year's move, and nothing else.
 *
 * The move is made when the button on this page is pressed, not when the page
 * opens, so mail software that opens links to scan them never makes a move.
 */
export default async function EmailTurnPage({
  searchParams,
}: {
  searchParams: Promise<{ t?: string; a?: string }>;
}) {
  const { t, a } = await searchParams;
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-6 px-6 py-16">
      <EmailTurn token={t ?? ""} wanted={a ?? null} />
    </main>
  );
}
