/** Sends the sign-in email. The API depends on this interface, not on a provider. */
export interface Mailer {
  sendMagicLink(input: { to: string; url: string; ttlMinutes: number }): Promise<void>;
}

function magicLinkEmail(url: string, ttlMinutes: number) {
  const subject = "Your Civilizations sign-in link";
  const text = [
    "Sign in to Civilizations with this link:",
    "",
    url,
    "",
    `It works once and expires in ${ttlMinutes} minutes.`,
    "If you did not ask for it, you can ignore this email. Nobody can sign in without it.",
  ].join("\n");
  const html = `<!doctype html>
<html>
  <body style="font-family: system-ui, sans-serif; color: #1c1917; line-height: 1.5;">
    <p>Sign in to Civilizations:</p>
    <p>
      <a href="${url}" style="display: inline-block; padding: 10px 18px; background: #1c1917; color: #fafaf9; text-decoration: none; border-radius: 6px;">Sign in</a>
    </p>
    <p>The link works once and expires in ${ttlMinutes} minutes.</p>
    <p style="color: #78716c;">If you did not ask for it, you can ignore this email. Nobody can sign in without it.</p>
  </body>
</html>`;
  return { subject, text, html };
}

/** Sends through Resend's HTTP API. */
export function resendMailer(options: {
  apiKey: string;
  from: string;
  fetch?: typeof fetch;
}): Mailer {
  const send = options.fetch ?? fetch;
  return {
    async sendMagicLink({ to, url, ttlMinutes }) {
      const response = await send("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ from: options.from, to: [to], ...magicLinkEmail(url, ttlMinutes) }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        // The status only. The response body can echo the recipient's address.
        throw new Error(`Resend responded with HTTP ${response.status}`);
      }
    },
  };
}

/**
 * For local development: writes the link to the log instead of sending an email,
 * so sign-in works with no email account. Never used in staging or production.
 */
export function logMailer(log: (entry: Record<string, unknown>) => void): Mailer {
  return {
    async sendMagicLink({ to, url }) {
      log({
        event: "auth.magic_link",
        note: "development only: link logged, not emailed",
        to,
        url,
      });
    },
  };
}
