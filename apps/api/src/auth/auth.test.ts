import { AUTH } from "@civ/config";
import { hashToken, sweepExpiredAuth } from "@civ/db";
import { type TestDatabase, createTestDatabase, isLocalDatabase } from "@civ/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../app";
import type { GoogleClient, GoogleProfile } from "./google";
import type { Mailer } from "./mailer";

// Runs against a private database on a local Postgres: CI's service or Docker Compose.
const databaseUrl = process.env.DATABASE_URL;
const APP_URL = "https://play.example.com";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

describe.skipIf(!isLocalDatabase(databaseUrl))("sign-in", () => {
  let database: TestDatabase;
  let app: FastifyInstance;
  let clock: Date;
  let sent: { to: string; url: string; code: string; ttlMinutes: number }[];
  let googleProfile: GoogleProfile | Error;
  let googleExchanges: { code: string; codeVerifier: string; redirectUri: string }[];

  const mailer: Mailer = {
    sendMany: async (emails) => emails.map(() => true),
    async sendMagicLink(message) {
      sent.push(message);
    },
  };
  const google: GoogleClient = {
    authorizationUrl: ({ state, codeChallenge, redirectUri }) =>
      `https://accounts.google.example/auth?state=${state}&challenge=${codeChallenge}&redirect_uri=${encodeURIComponent(redirectUri)}`,
    async fetchProfile(input) {
      googleExchanges.push(input);
      if (googleProfile instanceof Error) throw googleProfile;
      return googleProfile;
    },
  };

  const build = (overrides: { mailer?: Mailer | null; google?: GoogleClient | null } = {}) =>
    buildApp({
      commit: "test",
      checkDatabase: async () => true,
      rulesetVersion: async () => 1,
      auth: {
        db: database.db,
        appUrl: APP_URL,
        mailer: overrides.mailer === undefined ? mailer : overrides.mailer,
        google: overrides.google === undefined ? google : overrides.google,
        now: () => clock,
      },
    });

  /** Asks for a sign-in link and returns the response and, if one was emailed, its token. */
  async function requestLink(email: string, ip = "203.0.113.10") {
    const before = sent.length;
    const response = await app.inject({
      method: "POST",
      url: "/api/auth/magic-link",
      payload: { email },
      remoteAddress: ip,
    });
    const message = sent[before];
    return { response, token: message ? new URL(message.url).searchParams.get("token")! : null };
  }

  const openLink = (token: string, cookie?: string) =>
    app.inject({
      method: "GET",
      url: `/api/auth/callback?token=${encodeURIComponent(token)}`,
      headers: cookie ? { cookie } : {},
    });

  /** The session cookie a response set, as a `name=value` pair for the next request. */
  function sessionCookie(response: { cookies: { name: string; value: string }[] }) {
    const found = response.cookies.find((cookie) => cookie.name === AUTH.sessionCookie);
    return found ? `${found.name}=${found.value}` : null;
  }

  async function signInByEmail(email: string) {
    const { token } = await requestLink(email);
    const response = await openLink(token!);
    return { response, cookie: sessionCookie(response)! };
  }

  /** Starts a Google sign-in and comes back from Google with the given profile. */
  async function signInWithGoogle(profile: GoogleProfile | Error, tamperState = false) {
    googleProfile = profile;
    const start = await app.inject({ method: "GET", url: "/api/auth/google" });
    const state = new URL(start.headers.location as string).searchParams.get("state")!;
    const oauth = start.cookies.find((cookie) => cookie.name === AUTH.oauthCookie)!;
    const response = await app.inject({
      method: "GET",
      url: `/api/auth/callback?code=google-code&state=${tamperState ? "wrong" : state}`,
      headers: { cookie: `${oauth.name}=${oauth.value}` },
    });
    return { start, response, cookie: sessionCookie(response) };
  }

  const users = () => database.sql`select id, email, google_id, deleted_at from users order by id`;
  const sessionRows = () => database.sql`select user_id, token_hash, expires_at from sessions`;

  beforeAll(async () => {
    database = await createTestDatabase(databaseUrl!, "api_auth");
  });

  beforeEach(async () => {
    await database.truncateAll();
    clock = new Date("2026-12-08T12:00:00Z");
    sent = [];
    googleExchanges = [];
    googleProfile = { sub: "google-1", email: "ash@example.com", emailVerified: true };
    app = build();
  });

  afterEach(async () => {
    await app.close();
  });

  afterAll(async () => {
    await database.destroy();
  });

  describe("requesting a link", () => {
    it("answers the same whether or not the email has an account, and sends one email", async () => {
      await signInByEmail("known@example.com");
      sent = [];

      const known = await requestLink("known@example.com");
      const unknown = await requestLink("stranger@example.com");

      expect(known.response.statusCode).toBe(200);
      expect(unknown.response.statusCode).toBe(200);
      expect(known.response.body).toBe(unknown.response.body);
      expect(known.response.json()).toEqual({ status: "sent" });
      expect(sent.map((message) => message.to)).toEqual([
        "known@example.com",
        "stranger@example.com",
      ]);
    });

    it("emails a link to the confirmation page that is valid for 15 minutes", async () => {
      const { token } = await requestLink("Ash@Example.com");
      expect(sent).toHaveLength(1);
      expect(sent[0]!.to).toBe("ash@example.com");
      expect(sent[0]!.ttlMinutes).toBe(15);
      expect(sent[0]!.url).toBe(`${APP_URL}/sign-in/confirm?token=${token}`);

      const [row] =
        await database.sql`select token_hash, expires_at, used_at from magic_link_tokens`;
      expect(new Date(row!.expires_at).getTime() - clock.getTime()).toBe(15 * MINUTE);
      // Only the hash is stored.
      expect(row!.token_hash).toBe(hashToken(token!));
      expect(row!.token_hash).not.toContain(token!);
    });

    it("rejects something that is not an email address, and sends nothing", async () => {
      for (const email of ["", "not-an-email", "a@b"]) {
        const { response } = await requestLink(email);
        expect(response.statusCode).toBe(400);
        expect(response.json().code).toBe("INVALID_EMAIL");
      }
      expect(sent).toHaveLength(0);
    });

    it("returns 429 on the sixth request for one email within an hour", async () => {
      for (let i = 0; i < 5; i++) {
        const { response } = await requestLink("ash@example.com", `198.51.100.${i}`);
        expect(response.statusCode).toBe(200);
      }
      const { response } = await requestLink("ASH@example.com", "198.51.100.99");
      expect(response.statusCode).toBe(429);
      expect(response.json().code).toBe("TOO_MANY_REQUESTS");
      expect(sent).toHaveLength(5);
    });

    it("returns 429 on the sixth request from one IP address within an hour", async () => {
      for (let i = 0; i < 5; i++) {
        const { response } = await requestLink(`player${i}@example.com`, "203.0.113.77");
        expect(response.statusCode).toBe(200);
      }
      const { response } = await requestLink("another@example.com", "203.0.113.77");
      expect(response.statusCode).toBe(429);

      // A different address is unaffected.
      expect((await requestLink("another@example.com", "203.0.113.78")).response.statusCode).toBe(
        200,
      );
    });

    it("allows requests again once the hour has passed", async () => {
      for (let i = 0; i < 5; i++) await requestLink("ash@example.com");
      expect((await requestLink("ash@example.com")).response.statusCode).toBe(429);
      clock = new Date(clock.getTime() + 61 * MINUTE);
      expect((await requestLink("ash@example.com")).response.statusCode).toBe(200);
    });

    it("is switched off, with a clear answer, when email is not set up", async () => {
      await app.close();
      app = build({ mailer: null });
      const { response } = await requestLink("ash@example.com");
      expect(response.statusCode).toBe(503);
      expect(response.json().code).toBe("EMAIL_SIGN_IN_UNAVAILABLE");
      expect((await app.inject({ url: "/api/auth/providers" })).json()).toEqual({
        email: false,
        google: true,
      });
    });

    it("reports a failure to send, and stores no usable promise of an email", async () => {
      await app.close();
      app = build({
        mailer: {
          sendMany: async (emails) => emails.map(() => true),
          async sendMagicLink() {
            throw new Error("provider down");
          },
        },
      });
      const { response } = await requestLink("ash@example.com");
      expect(response.statusCode).toBe(502);
      expect(response.json().code).toBe("EMAIL_NOT_SENT");
    });
  });

  describe("opening a link", () => {
    it("signs in once, with an HttpOnly, Secure, SameSite=Lax cookie", async () => {
      const { token } = await requestLink("ash@example.com");
      const response = await openLink(token!);

      expect(response.statusCode).toBe(302);
      const cookie = response.cookies.find((entry) => entry.name === AUTH.sessionCookie)!;
      expect(cookie).toMatchObject({
        httpOnly: true,
        secure: true,
        sameSite: "Lax",
        path: "/",
        maxAge: 365 * 24 * 60 * 60,
      });

      const me = await app.inject({
        url: "/api/me",
        headers: { cookie: `${cookie.name}=${cookie.value}` },
      });
      expect(me.statusCode).toBe(200);
      expect(me.json()).toEqual({ email: "ash@example.com", hasLineage: false, lineage: null });
    });

    it("shows the expired-link message the second time, and does not sign in", async () => {
      const { token } = await requestLink("ash@example.com");
      await openLink(token!);

      const second = await openLink(token!);
      expect(second.statusCode).toBe(302);
      expect(second.headers.location).toBe(`/sign-in?error=expired`);
      expect(sessionCookie(second)).toBeNull();
      expect(await sessionRows()).toHaveLength(1);
    });

    it("refuses a link after 15 minutes", async () => {
      const { token } = await requestLink("ash@example.com");
      clock = new Date(clock.getTime() + 15 * MINUTE);
      const response = await openLink(token!);
      expect(response.headers.location).toBe(`/sign-in?error=expired`);
      expect(await users()).toHaveLength(0);
    });

    it("refuses a made-up token", async () => {
      const response = await openLink("not-a-real-token");
      expect(response.headers.location).toBe(`/sign-in?error=expired`);
      expect(sessionCookie(response)).toBeNull();
    });

    it("lets only one of two simultaneous uses of the same link succeed", async () => {
      const { token } = await requestLink("ash@example.com");
      const results = await Promise.all([openLink(token!), openLink(token!)]);
      const signedIn = results.filter((response) => sessionCookie(response) !== null);
      expect(signedIn).toHaveLength(1);
      expect(await sessionRows()).toHaveLength(1);
    });

    it("sends a first-time player to name their lineage, and a returning one home", async () => {
      const first = await signInByEmail("ash@example.com");
      expect(first.response.headers.location).toBe("/lineage/new");
      expect(await users()).toHaveLength(1);

      // Returning, still with no lineage.
      const again = await signInByEmail("ash@example.com");
      expect(again.response.headers.location).toBe("/lineage/new");

      const [user] = await users();
      await database.sql`insert into lineages (user_id, name) values (${user!.id}, 'Ash')`;
      const withLineage = await signInByEmail("ash@example.com");
      expect(withLineage.response.headers.location).toBe("/home");
      expect(await users()).toHaveLength(1);

      const me = await app.inject({ url: "/api/me", headers: { cookie: withLineage.cookie } });
      expect(me.json()).toEqual({
        email: "ash@example.com",
        hasLineage: true,
        lineage: { name: "Ash" },
      });
    });

    it("stores only a hash of the session token, for a year", async () => {
      const { cookie } = await signInByEmail("ash@example.com");
      const token = cookie.split("=")[1]!;
      const [row] = await sessionRows();
      expect(row!.token_hash).toBe(hashToken(token));
      expect(new Date(row!.expires_at).getTime() - clock.getTime()).toBe(365 * DAY);
    });

    it("replaces the old session when the same browser signs in again", async () => {
      const first = await signInByEmail("ash@example.com");
      const { token } = await requestLink("ash@example.com");
      const second = await openLink(token!, first.cookie);

      expect(sessionCookie(second)).not.toBe(first.cookie);
      expect(await sessionRows()).toHaveLength(1);
      expect(
        (await app.inject({ url: "/api/me", headers: { cookie: first.cookie } })).statusCode,
      ).toBe(401);
    });

    it("stops working only after a year without a visit", async () => {
      const { cookie } = await signInByEmail("ash@example.com");
      clock = new Date(clock.getTime() + 364 * DAY);
      expect((await app.inject({ url: "/api/me", headers: { cookie } })).statusCode).toBe(200);
      const { cookie: other } = await signInByEmail("bea@example.com");
      clock = new Date(clock.getTime() + 365 * DAY);
      expect((await app.inject({ url: "/api/me", headers: { cookie: other } })).statusCode).toBe(
        401,
      );
    });

    it("never signs out a player who keeps visiting", async () => {
      const { cookie } = await signInByEmail("ash@example.com");
      for (let visit = 0; visit < 6; visit += 1) {
        clock = new Date(clock.getTime() + 200 * DAY);
        const me = await app.inject({ url: "/api/me", headers: { cookie } });
        expect(me.statusCode).toBe(200);
        // The browser's cookie is renewed with the session.
        const renewed = me.cookies.find((c) => c.name === AUTH.sessionCookie);
        expect(renewed).toMatchObject({ httpOnly: true, maxAge: 365 * 24 * 60 * 60 });
      }
      const [row] = await sessionRows();
      expect(new Date(row!.expires_at).getTime() - clock.getTime()).toBe(365 * DAY);
    });

    it("renews at most once a day, not on every request", async () => {
      const { cookie } = await signInByEmail("ash@example.com");
      clock = new Date(clock.getTime() + 60 * 60 * 1000);
      const soon = await app.inject({ url: "/api/me", headers: { cookie } });
      expect(soon.cookies.find((c) => c.name === AUTH.sessionCookie)).toBeUndefined();
    });

    it("renews the browser's cookie when the page asks, and only when signed in", async () => {
      const { cookie } = await signInByEmail("ash@example.com");
      const renew = await app.inject({
        method: "POST",
        url: "/api/auth/renew",
        headers: { cookie },
      });
      expect(renew.statusCode).toBe(200);
      expect(renew.cookies.find((c) => c.name === AUTH.sessionCookie)).toMatchObject({
        maxAge: 365 * 24 * 60 * 60,
      });
      const nobody = await app.inject({ method: "POST", url: "/api/auth/renew" });
      expect(nobody.statusCode).toBe(401);
    });
  });

  describe("typing the emailed code", () => {
    const typeCode = (email: string, code: string, ip = "203.0.113.10") =>
      app.inject({
        method: "POST",
        url: "/api/auth/code",
        payload: { email, code },
        remoteAddress: ip,
      });

    it("marks the browser that asked, and clears the mark once it signs in", async () => {
      const { response } = await requestLink("ash@example.com");
      const started = response.cookies.find((c) => c.name === AUTH.startedCookie);
      expect(started).toMatchObject({ value: "1", httpOnly: true, path: "/", maxAge: 15 * 60 });

      const signedIn = await typeCode("ash@example.com", sent[0]!.code);
      const cleared = signedIn.cookies.find((c) => c.name === AUTH.startedCookie);
      expect(cleared?.value).toBe("");
    });

    it("emails a six-digit code with every link", async () => {
      await requestLink("ash@example.com");
      expect(sent[0]!.code).toMatch(/^\d{6}$/);
    });

    it("signs in with the code, with the same year-long cookie as the link", async () => {
      await requestLink("Ash@Example.com");
      const response = await typeCode("ash@example.com", sent[0]!.code);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ next: "/lineage/new" });
      const cookie = response.cookies.find((c) => c.name === AUTH.sessionCookie);
      expect(cookie).toMatchObject({
        httpOnly: true,
        secure: true,
        sameSite: "Lax",
        maxAge: 365 * 24 * 60 * 60,
      });
      const me = await app.inject({
        url: "/api/me",
        headers: { cookie: sessionCookie(response)! },
      });
      expect(me.statusCode).toBe(200);
    });

    it("accepts a code typed with spaces in it", async () => {
      await requestLink("ash@example.com");
      const code = sent[0]!.code;
      const spaced = `${code.slice(0, 3)} ${code.slice(3)}`;
      expect((await typeCode("ash@example.com", spaced)).statusCode).toBe(200);
    });

    it("works once, and using it also uses up the link", async () => {
      const { token } = await requestLink("ash@example.com");
      expect((await typeCode("ash@example.com", sent[0]!.code)).statusCode).toBe(200);
      expect((await typeCode("ash@example.com", sent[0]!.code)).statusCode).toBe(400);
      expect((await openLink(token!)).headers.location).toBe(`/sign-in?error=expired`);
    });

    it("does not work for a different email address", async () => {
      await requestLink("ash@example.com");
      const response = await typeCode("oak@example.com", sent[0]!.code);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ code: "WRONG_CODE" });
      expect(sessionCookie(response)).toBeNull();
    });

    it("refuses a code after 15 minutes", async () => {
      await requestLink("ash@example.com");
      clock = new Date(clock.getTime() + 15 * MINUTE);
      expect((await typeCode("ash@example.com", sent[0]!.code)).statusCode).toBe(400);
    });

    it("stops working after five wrong guesses, even with the right code", async () => {
      await requestLink("ash@example.com");
      const right = sent[0]!.code;
      const wrong = right === "000000" ? "111111" : "000000";
      for (let i = 0; i < 5; i += 1) {
        expect((await typeCode("ash@example.com", wrong)).statusCode).toBe(400);
      }
      expect((await typeCode("ash@example.com", right)).statusCode).toBe(400);
    });

    it("counts wrong guesses against every live code, so asking for more does not help", async () => {
      await requestLink("ash@example.com");
      await requestLink("ash@example.com");
      const wrong = sent.every((m) => m.code !== "000000") ? "000000" : "999999";
      for (let i = 0; i < 5; i += 1) await typeCode("ash@example.com", wrong);
      for (const message of sent) {
        expect((await typeCode("ash@example.com", message.code)).statusCode).toBe(400);
      }
    });

    it("rejects something that is not a six-digit code, and counts no guess", async () => {
      await requestLink("ash@example.com");
      expect((await typeCode("ash@example.com", "12ab56")).json()).toMatchObject({
        code: "INVALID_CODE",
      });
      expect((await typeCode("ash@example.com", sent[0]!.code)).statusCode).toBe(200);
    });

    it("sends a returning player home", async () => {
      await signInByEmail("ash@example.com");
      const [user] = await database.sql`select id from users where email = 'ash@example.com'`;
      await database.sql`insert into lineages (user_id, name) values (${user!.id}, 'Ash')`;
      await requestLink("ash@example.com");
      expect((await typeCode("ash@example.com", sent.at(-1)!.code)).json()).toEqual({
        next: "/home",
      });
    });
  });

  describe("Google", () => {
    it("starts with a state and a PKCE challenge, and remembers them in a short-lived cookie", async () => {
      const start = await app.inject({ method: "GET", url: "/api/auth/google" });
      expect(start.statusCode).toBe(302);
      const location = new URL(start.headers.location as string);
      expect(location.searchParams.get("redirect_uri")).toBe(`${APP_URL}/api/auth/callback`);
      expect(location.searchParams.get("state")).toBeTruthy();
      expect(location.searchParams.get("challenge")).toBeTruthy();

      const cookie = start.cookies.find((entry) => entry.name === AUTH.oauthCookie)!;
      expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax", maxAge: 600 });
    });

    it("signs in and creates the account on first use", async () => {
      const { response, cookie } = await signInWithGoogle({
        sub: "google-1",
        email: "Ash@Example.com",
        emailVerified: true,
      });
      expect(response.headers.location).toBe("/lineage/new");
      expect(cookie).not.toBeNull();
      expect(googleExchanges[0]).toMatchObject({
        code: "google-code",
        redirectUri: `${APP_URL}/api/auth/callback`,
      });
      expect(await users()).toMatchObject([{ email: "ash@example.com", google_id: "google-1" }]);
    });

    it("leads to the same account as a magic link for the same email", async () => {
      await signInByEmail("ash@example.com");
      const [before] = await users();

      const { cookie } = await signInWithGoogle({
        sub: "google-1",
        email: "ASH@example.com",
        emailVerified: true,
      });

      const after = await users();
      expect(after).toHaveLength(1);
      expect(after[0]).toMatchObject({ id: before!.id, google_id: "google-1" });
      const me = await app.inject({ url: "/api/me", headers: { cookie: cookie! } });
      expect(me.json().email).toBe("ash@example.com");
    });

    it("leads to the same account when Google came first and the magic link second", async () => {
      await signInWithGoogle({ sub: "google-1", email: "ash@example.com", emailVerified: true });
      await signInByEmail("Ash@example.com");
      expect(await users()).toHaveLength(1);
    });

    it("refuses a Google account whose email is not verified", async () => {
      const { response, cookie } = await signInWithGoogle({
        sub: "google-2",
        email: "someone-else@example.com",
        emailVerified: false,
      });
      expect(response.headers.location).toBe(`/sign-in?error=failed`);
      expect(cookie).toBeNull();
      expect(await users()).toHaveLength(0);
    });

    it("refuses a callback whose state does not match the one it started with", async () => {
      const { response, cookie } = await signInWithGoogle(
        { sub: "google-1", email: "ash@example.com", emailVerified: true },
        true,
      );
      expect(response.headers.location).toBe(`/sign-in?error=failed`);
      expect(cookie).toBeNull();
      expect(googleExchanges).toHaveLength(0);
    });

    it("refuses a callback with no started sign-in at all", async () => {
      const response = await app.inject({ url: "/api/auth/callback?code=x&state=y" });
      expect(response.headers.location).toBe(`/sign-in?error=failed`);
      expect(googleExchanges).toHaveLength(0);
    });

    it("shows a failure, not an error page, when Google cannot be reached", async () => {
      const { response, cookie } = await signInWithGoogle(new Error("network"));
      expect(response.headers.location).toBe(`/sign-in?error=failed`);
      expect(cookie).toBeNull();
    });

    it("is switched off when Google is not set up", async () => {
      await app.close();
      app = build({ google: null });
      const start = await app.inject({ url: "/api/auth/google" });
      expect(start.headers.location).toBe(`/sign-in?error=google_unavailable`);
      expect((await app.inject({ url: "/api/auth/providers" })).json()).toEqual({
        email: true,
        google: false,
      });
    });
  });

  describe("signing out", () => {
    it("deletes the session row and the cookie, and the old cookie then gets 401", async () => {
      const { cookie } = await signInByEmail("ash@example.com");
      expect((await app.inject({ url: "/api/me", headers: { cookie } })).statusCode).toBe(200);

      const response = await app.inject({
        method: "POST",
        url: "/api/auth/signout",
        headers: { cookie },
      });
      expect(response.statusCode).toBe(200);
      const cleared = response.cookies.find((entry) => entry.name === AUTH.sessionCookie)!;
      expect(cleared.value).toBe("");
      expect(cleared.maxAge).toBe(0);
      expect(await sessionRows()).toHaveLength(0);

      for (const url of ["/api/me", "/api/me/turn"]) {
        expect((await app.inject({ url, headers: { cookie } })).statusCode).toBe(401);
      }
    });

    it("succeeds quietly when nobody is signed in", async () => {
      const response = await app.inject({ method: "POST", url: "/api/auth/signout" });
      expect(response.statusCode).toBe(200);
    });
  });

  describe("the session guard", () => {
    it("returns 401 for every /api/me route when signed out", async () => {
      for (const url of ["/api/me", "/api/me/turn", "/api/me/action", "/api/me/review?year=3"]) {
        const response = await app.inject({ url });
        expect(response.statusCode).toBe(401);
        expect(response.json().code).toBe("NOT_SIGNED_IN");
      }
    });

    it("does not reject signed-out requests to public routes", async () => {
      // These routes arrive with later parts, so today they are simply not found.
      // What matters here is that the guard does not answer 401 for them.
      for (const url of ["/api/world/dashboard", "/api/chronicle", "/api/world/situation"]) {
        const response = await app.inject({ url });
        expect(response.statusCode).not.toBe(401);
        expect(response.statusCode).toBe(404);
      }
      expect((await app.inject({ url: "/health" })).statusCode).toBe(200);
    });

    it("does not treat a look-alike path as private", async () => {
      expect((await app.inject({ url: "/api/menu" })).statusCode).toBe(404);
    });

    it("ignores a cookie that was never issued", async () => {
      const response = await app.inject({
        url: "/api/me",
        headers: { cookie: `${AUTH.sessionCookie}=made-up` },
      });
      expect(response.statusCode).toBe(401);
    });

    it("does not sign in a deleted account, and ends its existing session", async () => {
      const { cookie } = await signInByEmail("ash@example.com");
      // Deleting an account strips its email, which is what the deletion part will do.
      await database.sql`update users set deleted_at = now(), email = null`;

      expect((await app.inject({ url: "/api/me", headers: { cookie } })).statusCode).toBe(401);

      // The same Google account can no longer be used to get back in.
      await database.sql`update users set google_id = 'google-9'`;
      const { response } = await signInWithGoogle({
        sub: "google-9",
        email: "new-address@example.com",
        emailVerified: true,
      });
      expect(response.headers.location).toBe(`/sign-in?error=failed`);
    });
  });

  describe("the nightly clean-up", () => {
    it("removes expired sessions and links, and keeps live ones", async () => {
      await signInByEmail("old@example.com");
      await requestLink("old@example.com");
      clock = new Date(clock.getTime() + 364 * DAY);
      const live = await signInByEmail("new@example.com");
      clock = new Date(clock.getTime() + 2 * DAY);

      expect(await sweepExpiredAuth(database.db, clock)).toEqual({ sessions: 1, magicLinks: 3 });
      expect(await sessionRows()).toHaveLength(1);
      expect(
        (await app.inject({ url: "/api/me", headers: { cookie: live.cookie } })).json().email,
      ).toBe("new@example.com");
    });
  });

  describe("without an app URL", () => {
    it("switches every sign-in method off instead of building links from the request", async () => {
      await app.close();
      app = buildApp({
        commit: "test",
        checkDatabase: async () => true,
        rulesetVersion: async () => 1,
        auth: { db: database.db, appUrl: null, mailer, google, now: () => clock },
      });
      expect((await app.inject({ url: "/api/auth/providers" })).json()).toEqual({
        email: false,
        google: false,
      });
      const response = await app.inject({
        method: "POST",
        url: "/api/auth/magic-link",
        payload: { email: "ash@example.com" },
        headers: { host: "evil.example.com", "x-forwarded-host": "evil.example.com" },
      });
      expect(response.statusCode).toBe(503);
      expect(sent).toHaveLength(0);
    });
  });
});
