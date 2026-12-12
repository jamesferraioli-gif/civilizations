/** Sends the sign-in email. The API depends on this interface, not on a provider. */
export interface Mailer {
  sendMagicLink(input: {
    to: string;
    url: string;
    code: string;
    ttlMinutes: number;
  }): Promise<void>;
}

function magicLinkEmail(url: string, code: string, ttlMinutes: number) {
  // The code goes in the subject, so it shows in the phone's notification.
  const subject = `Your Civilizations sign-in code: ${code}`;
  const text = [
    `Your sign-in code is ${code}`,
    "",
    "Type it into Civilizations where you asked for it.",
    "",
    "On a phone, type the code rather than using the link below: the link can open",
    "your email app's own browser, which forgets you as soon as you leave it.",
    "",
    "On a computer, this link signs you in too:",
    url,
    "",
    `The code and the link work once and expire in ${ttlMinutes} minutes.`,
    "If you did not ask for this, you can ignore this email. Nobody can sign in without it.",
  ].join("\n");
  const html = `<!doctype html>
<html>
  <body style="font-family: system-ui, sans-serif; color: #1c1917; line-height: 1.5;">
    <p>Your sign-in code:</p>
    <p style="font-size: 32px; font-weight: 700; letter-spacing: 6px; margin: 8px 0 16px;">${code}</p>
    <p>Type it into Civilizations where you asked for it.</p>
    <p><strong>On a phone, type the code</strong> rather than tapping the button below. The button can open your email app's own browser, which forgets you as soon as you leave it.</p>
    <p style="color: #57534e;">On a computer, this button signs you in too:</p>
    <p>
      <a href="${url}" style="display: inline-block; padding: 8px 16px; background: #e7e5e4; color: #1c1917; text-decoration: none; border-radius: 6px;">Sign in on a computer</a>
    </p>
    <p>The code and the link work once and expire in ${ttlMinutes} minutes.</p>
    <p style="color: #78716c;">If you did not ask for this, you can ignore this email. Nobody can sign in without it.</p>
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
    async sendMagicLink({ to, url, code, ttlMinutes }) {
      const response = await send("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          from: options.from,
          to: [to],
          ...magicLinkEmail(url, code, ttlMinutes),
        }),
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
    async sendMagicLink({ to, url, code }) {
      log({
        event: "auth.magic_link",
        note: "development only: link and code logged, not emailed",
        to,
        url,
        code,
      });
    },
  };
}
