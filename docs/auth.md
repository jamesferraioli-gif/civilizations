# Sign-in and sessions

Players sign in with a code or link emailed to them, or with Google. There are no passwords.
Signing in for the first time creates the account.

## How it works

**Emailed link.** The player enters an email address. The API stores a one-time token and
emails a link to `/sign-in/confirm?token=…`. That page has one button. Pressing it calls
`/api/auth/callback`, which uses the token up and starts a session. The button exists because
some email software opens every link in a message to scan it, and that would otherwise spend
the link before the player saw it.

**Emailed code.** The same email carries a six-digit code (also in the subject, so it shows in
a phone's notification). The sign-in page asks for it straight after sending, and
`POST /api/auth/code` checks it. This is the way to sign in on a phone: an email app usually
opens links in its own built-in browser, which keeps its own cookies, so a player who taps
the link is signed in there and not in the browser they play in. Typing the code signs in
the browser in front of them. The code works once, expires with the link, and stops working
after 5 wrong guesses; a wrong guess counts against every live code for that address.

**Staying signed in on a phone.** Three things keep a phone player in the browser they play
in:

- Asking for an email sets a short-lived `civ_signin_started` cookie in that browser. The
  page the link opens checks for it. Without it, the link was opened somewhere else (usually
  an email app's built-in browser), and the page says to go back and type the code, with a
  "Sign in here instead" button for anyone who means it. Signing in clears the cookie.
- The sign-in page remembers, for that tab, that a code was sent. A phone that reloads the
  page on the way back from the email app still shows the code box.
- After sign-in, redirects are relative, so the player stays on the address they are using
  (`www.` or not, or the host's own address) and the cookie set there is the one they keep.

**Google.** `/api/auth/google` sends the browser to Google with a one-time `state` value and
a PKCE challenge, both remembered in a ten-minute cookie. Google sends the browser back to
`/api/auth/callback`, which checks the `state`, exchanges the code, and starts a session. A
Google account whose email is not verified is refused.

**One email, one account.** Emails are compared in lowercase. A Google sign-in is matched to
an account by its email first, so Google and an emailed link with the same address always
reach the same `users` row.

**Sessions.** A session is a random token in the `civ_session` cookie: HttpOnly, Secure,
SameSite=Lax, a year, renewed on each day's first visit (and by a daily `POST /api/auth/renew` from the browser), so a player who keeps playing is never asked to sign in again. Every sign-in makes a new session. Signing out deletes the session row
and the cookie.

**After signing in.** A player with no lineage goes to `/lineage/new`. A player with one goes
to `/home`. Naming a lineage is described in `docs/acceptance-lineage-naming.md`.

## Routes

| Route                       | What it does                                                                              |
| --------------------------- | ----------------------------------------------------------------------------------------- |
| `POST /api/auth/magic-link` | Emails a link and a code. Same answer whether or not the email has an account.            |
| `POST /api/auth/code`       | Signs in with the emailed code. Returns where to go next.                                 |
| `GET /api/auth/google`      | Starts a Google sign-in.                                                                  |
| `GET /api/auth/callback`    | Finishes either kind of sign-in, sets the cookie, redirects.                              |
| `POST /api/auth/signout`    | Deletes the session and the cookie.                                                       |
| `GET /api/auth/providers`   | Which methods are switched on: `{ "email": true, "google": false }`.                      |
| `GET /api/me`               | The signed-in player: `{ "email": "…", "hasLineage": false, "lineage": null }`. Else 401. |

The browser reaches all of these through the web app's own address. `apps/web/app/api/[...path]`
passes every `/api` request on to the API service, so the cookie belongs to one address.

## Public and private routes

Every route under `/api/me` is private. A request without a valid session gets `401` with
`{ "code": "NOT_SIGNED_IN" }`. This is one rule in one place (the session hook in
`apps/api/src/auth/plugin.ts`), so a new `/api/me/...` route is private without any extra code.

Every other route is open to spectators. The session hook still sets `request.user` (the
player, or `null`), so a public route can show more to a signed-in player. Two helpers make
the choice visible in route code:

```ts
app.get("/api/world/dashboard", { preHandler: optionalUser }, handler); // public
app.post("/api/admin/thing", { preHandler: requireUser }, handler); // private, outside /api/me
```

## Limits

| Limit                            | Value                      |
| -------------------------------- | -------------------------- |
| Emailed link lifetime            | 15 minutes                 |
| Uses per link                    | 1                          |
| Link requests per email address  | 5 per hour                 |
| Link requests per IP address     | 5 per hour                 |
| Callback requests per IP address | 30 per minute              |
| Session lifetime                 | 1 year from the last visit |

The values live in `packages/config/src/auth.ts`. The sixth link request in an hour gets `429`.
Link requests are counted in the database, so the limit holds across restarts and deploys.

## What is stored

Only SHA-256 hashes of link tokens and session tokens are stored. A copy of the database does
not contain anything that can be used to sign in. The worker deletes expired sessions and
links on each due run.

## Settings

| Name                   | Service | Notes                                                           |
| ---------------------- | ------- | --------------------------------------------------------------- |
| `APP_URL`              | api     | Public address of the web app. Every link and redirect uses it. |
| `RESEND_API_KEY`       | api     | Secret. With `EMAIL_FROM`, switches email sign-in on.           |
| `EMAIL_FROM`           | api     | Sender, for example `Civilizations <signin@yourdomain.com>`.    |
| `GOOGLE_CLIENT_ID`     | api     | With the secret, switches Google sign-in on.                    |
| `GOOGLE_CLIENT_SECRET` | api     | Secret.                                                         |

A method with missing settings is switched off and the sign-in page does not offer it. Nothing
fails to start. Links are never built from the address in a request, which a caller can forge.

On your own computer no settings are needed: the API prints the sign-in link in its log
instead of emailing it. That fallback does not exist in staging or production.

## Setting up Resend (email)

1. Create an account at resend.com.
2. **Domains → Add Domain.** Enter a domain you own and add the DNS records Resend shows at
   your domain registrar. Wait until Resend shows the domain as verified. Without a verified
   domain, Resend only delivers to your own address.
3. **API Keys → Create API Key.** Permission: _Sending access_. Copy the key.
4. In Render, open `civ-staging-api` → **Environment** and add:
   - `RESEND_API_KEY`: the key
   - `EMAIL_FROM`: `Civilizations <signin@your-verified-domain>`
5. Save. Render restarts the API. The sign-in page now shows the email form.

## Setting up Google

1. Go to console.cloud.google.com and create a project named Civilizations.
2. **APIs & Services → OAuth consent screen.** User type _External_. Fill in the app name and
   your email. Scopes: none beyond the defaults. Publish the app when you are ready for anyone
   to sign in; before that, only test users you list can.
3. **APIs & Services → Credentials → Create Credentials → OAuth client ID.** Type: _Web
   application_. Under **Authorized redirect URIs** add exactly:
   `https://civ-staging-web.onrender.com/api/auth/callback`
4. Copy the client ID and client secret.
5. In Render, open `civ-staging-api` → **Environment** and add `GOOGLE_CLIENT_ID` and
   `GOOGLE_CLIENT_SECRET`. Save.

Enter keys and secrets only in Render. Never put them in the repository, an issue or a chat.

## Known limits

- The per-IP limit uses the address reported by the forwarding header. Someone who sends
  requests straight to the API service can lie about it. The per-email limit does not depend
  on it, so one inbox still cannot be sent more than five links an hour. Closing the API
  service to the public internet removes the gap and is a launch-hardening item.
- Deleting an account ends its sessions' access immediately, because a session only counts
  while its account is not deleted.
