import type { Metadata } from "next";
import Link from "next/link";
import { Contact, LegalPage, Section } from "../../components/legal/legal-page";
import { LEGAL_UPDATED, MINIMUM_AGE, contactEmail } from "../../lib/legal";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Terms · Civilizations" };

/** The rules for using the game, in plain words. */
export default function TermsPage() {
  const email = contactEmail();
  return (
    <LegalPage title="Terms of use" updated={LEGAL_UPDATED}>
      <Section title="The game">
        <p>
          Civilizations is an online game in which every player shares one world and makes one move
          a day. By creating an account you agree to these terms and to the{" "}
          <Link href="/privacy">privacy policy</Link>.
        </p>
      </Section>

      <Section title="Who can have an account">
        <p>
          You must be {MINIMUM_AGE} or over to create an account. Children are welcome to play
          together with a parent or guardian, on that adult&rsquo;s account. The adult is
          responsible for the account and for how it is used. One account per person.
        </p>
      </Section>

      <Section title="Lineage names">
        <p>
          Your lineage name is the one thing you write that other players see, and it cannot be
          changed. It must be suitable for all ages. Do not use a real person&rsquo;s name, anything
          offensive, or anything that pretends to be the game or its staff. We may remove an account
          whose name breaks this rule.
        </p>
      </Section>

      <Section title="Playing fairly">
        <ul>
          <li>Do not use more than one account, or automated tools, to play.</li>
          <li>Do not try to break, overload or get around the game&rsquo;s protections.</li>
          <li>Do not use the game to harass anyone or to do anything unlawful.</li>
        </ul>
        <p>We may suspend or remove an account that does.</p>
      </Section>

      <Section title="The game changes, and worlds end">
        <p>
          The game is new and still being built. Rules, features and balance will change. Worlds are
          meant to end: a civilization can collapse and everyone starts again. We may also reset or
          end a world, or pause the game, when we need to. Nothing in the game (gold, skills,
          records or titles) has any value outside it.
        </p>
      </Section>

      <Section title="No guarantees">
        <p>
          The game is provided as it is. We try to keep it running and correct, but we do not
          promise that it will always be available or free of faults, and to the extent the law
          allows we are not liable for loss arising from using it.
        </p>
      </Section>

      <Section title="Leaving">
        <p>
          You can stop at any time and delete your account from <Link href="/me">your profile</Link>
          .
        </p>
      </Section>

      <Section title="Changes and contact">
        <p>
          If these terms change in a way that matters, we will say so in the game or by email. To
          reach us, <Contact email={email} />.
        </p>
      </Section>
    </LegalPage>
  );
}
