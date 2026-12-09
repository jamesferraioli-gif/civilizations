# Acceptance: Account sign-in and sessions

Status of each "done when" item for this part. All of them are proven by
`apps/api/src/auth/auth.test.ts`, which runs the real API against a real Postgres 16 with a
stand-in for the email provider and for Google. The tests run in CI on every push. The flow
was also run end to end through the built web app and API on a local machine.

## Done when

| #   | Check                                                                                                                                | Status   |
| --- | ------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| 1   | Requesting a link gives the same neutral answer for a known and an unknown email, and sends one email with a link valid 15 minutes   | Verified |
| 2   | Opening the link once sets an HttpOnly, Secure, SameSite=Lax cookie; opening it again shows the expired-link message and no sign-in  | Verified |
| 3   | Google and an emailed link with the same email reach the same `users` row                                                            | Verified |
| 4   | A first-time player is sent to `/lineage/new`; a returning player with a lineage is sent to `/home`                                  | Verified |
| 5   | Signing out deletes the session row and the cookie, and the old cookie then gets 401 on `/api/me` routes                             | Verified |
| 6   | Signed out, `/api/world/dashboard`, `/api/chronicle` and `/api/world/situation` are not rejected by the guard; `/api/me/turn` is 401 | Verified |
| 7   | The sixth link request from one IP address, or for one email, within an hour gets 429                                                | Verified |

Notes on individual items:

- **1.** The email itself is sent through Resend's API. Tests use a stand-in so no real email
  is sent; sending a real one needs the Resend settings in `docs/auth.md`.
- **2.** Two simultaneous uses of one link are also tested: exactly one signs in.
- **3.** Tested in both orders, and with different capitalisation of the address.
- **6.** Those three routes are built in later parts, so today they answer 404. The test
  checks that the answer is not 401, which is what this part owns.
- **7.** Counted in the database, per email and per IP separately. A request after the hour
  has passed is accepted again.

## Also covered

- Only hashes of tokens are stored.
- A Google account with an unverified email is refused.
- A Google callback with a wrong or missing `state` is refused before Google is contacted.
- A deleted account cannot sign in, and its existing session stops working.
- With no `APP_URL`, sign-in is switched off; links are never built from request headers.
- The worker removes expired sessions and links.

## Differences from the plan

- **Web and API addresses.** They are separate services, so the web app passes `/api`
  requests on to the API (`apps/web/app/api/[...path]/route.ts`). The browser sees one address.
- **Confirmation page.** The emailed link opens a page with a Sign in button instead of
  signing in directly, so email scanners cannot use the link up.
- **Rate limiting.** Link requests are limited by counting rows in Postgres, not in Redis.
  `@fastify/rate-limit` (in memory) covers the callback route only.
- **Placeholders.** `/lineage/new` and `/home` show the signed-in email and a sign-out
  button. Their real content belongs to later parts.

## Not verifiable here

Real email delivery and a real Google sign-in need accounts that only the owner can create.
Until the settings in `docs/auth.md` are added in Render, staging shows "Sign-in is not
switched on for this site yet."
