import type { Metadata } from "next";
import { EmailUnsubscribe } from "../../../components/email/email-unsubscribe";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Daily emails · Civilizations",
  referrer: "no-referrer",
  robots: { index: false },
};

/** Where the "Stop these emails" link in the daily email lands. No sign-in needed. */
export default async function EmailUnsubscribePage({
  searchParams,
}: {
  searchParams: Promise<{ t?: string }>;
}) {
  const { t } = await searchParams;
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-6 px-6 py-16">
      <EmailUnsubscribe token={t ?? ""} />
    </main>
  );
}
