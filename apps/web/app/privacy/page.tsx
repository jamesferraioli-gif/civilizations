import type { Metadata } from "next";
import Link from "next/link";
import { Contact, LegalPage, Section } from "../../components/legal/legal-page";
import { LEGAL_UPDATED, MINIMUM_AGE, contactEmail } from "../../lib/legal";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Privacy · Civilizations" };

/**
 * What the game collects and what it does with it. Every statement here is a
 * statement about the code: change the code and this page changes with it.
 * See docs/privacy-and-accounts.md for where each one comes from.
 */
export default function PrivacyPage() {
  const email = contactEmail();
  return (
    <LegalPage title="Privacy policy" updated={LEGAL_UPDATED}>
      <Section title="The short version">
        <ul>
          <li>We collect your email address so you can sign in and get the daily email.</li>
          <li>We do not sell your information, show adverts, or track you across other sites.</li>
          <li>Players cannot message or contact each other. There is no chat.</li>
          <li>
            Accounts are for adults aged {MINIMUM_AGE} or over. Children play alongside a parent, on
            the parent&rsquo;s account.
          </li>
          <li>You can delete your account yourself at any time.</li>
        </ul>
      </Section>

      <Section title="What we collect">
        <ul>
          <li>
            <strong>Your email address.</strong> You give it to sign in. If you use Google to sign
            in, Google gives us your email address and an identifier for your Google account, and
            nothing else.
          </li>
          <li>
            <strong>Your lineage name.</strong> You choose it, and it is public: other players can
            see it. Do not use your real name or your child&rsquo;s.
          </li>
          <li>
            <strong>What you do in the game.</strong> Your daily move and what became of your
            characters. Your move for the current year is never shown to other players.
          </li>
          <li>
            <strong>A sign-in cookie.</strong> One cookie keeps you signed in. We set no advertising
            or tracking cookies.
          </li>
          <li>
            <strong>Your internet address, briefly.</strong> When you ask for a sign-in email we
            note the address the request came from, to stop the form being abused. It is removed
            when the sign-in link expires.
          </li>
          <li>
            <strong>Error reports.</strong> If something breaks, a report of the error is sent to us
            so we can fix it.
          </li>
        </ul>
        <p>
          We do not ask for your name, date of birth, postal address, phone number or payment
          details.
        </p>
      </Section>

      <Section title="What we use it for">
        <ul>
          <li>To sign you in and keep your place in the game.</li>
          <li>
            To send the daily email: a recap of the year and a way to make your move. Every one has
            a link to turn it off, and you can turn it off on your profile.
          </li>
          <li>To keep the game running and fix faults.</li>
        </ul>
        <p>
          We do not use your information for advertising and we do not sell or rent it to anyone.
        </p>
      </Section>

      <Section title="Who else handles it">
        <p>
          We use a small number of companies to run the game. They handle information only to do
          that job for us:
        </p>
        <ul>
          <li>Render, which hosts the game and its database, in the United States.</li>
          <li>Upstash, which passes short-lived messages between parts of the game.</li>
          <li>Resend, which delivers our emails.</li>
          <li>Sentry, which receives error reports.</li>
          <li>Google, only if you choose to sign in with Google.</li>
        </ul>
      </Section>

      <Section title="Children">
        <p>
          The game is made for families, but accounts are for adults. You must be {MINIMUM_AGE} or
          over to create one. A child may play together with a parent or guardian on that
          adult&rsquo;s account. We do not knowingly collect personal information from children
          under 13. If you believe a child has created an account, <Contact email={email} /> and we
          will delete it.
        </p>
      </Section>

      <Section title="How long we keep it">
        <p>
          We keep your account for as long as you have it. When you delete it, your email address,
          your Google link, your sign-in sessions and your lineage name are erased straight away.
          What your characters did stays in the world&rsquo;s history under a placeholder name that
          cannot be traced to you.
        </p>
      </Section>

      <Section title="Your choices">
        <ul>
          <li>
            <strong>Delete your account:</strong> open <Link href="/me">your profile</Link> and
            choose &ldquo;Delete my account&rdquo;. It takes effect at once.
          </li>
          <li>
            <strong>Stop the daily email:</strong> use the link in any email, or the switch on your
            profile.
          </li>
          <li>
            <strong>Ask us anything about your information:</strong> <Contact email={email} />.
          </li>
        </ul>
      </Section>

      <Section title="Changes">
        <p>
          If this policy changes in a way that matters, we will say so in the game or by email
          before the change takes effect. The date at the top shows when it last changed.
        </p>
      </Section>
    </LegalPage>
  );
}
