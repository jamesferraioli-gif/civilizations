import { createHash } from "node:crypto";
import { AUTH } from "@civ/config";
import {
  type Database,
  type SignedInUser,
  consumeMagicLink,
  consumeSignInCode,
  countRecentMagicLinks,
  createMagicLink,
  createSession,
  deleteAccount,
  loadAdminStats,
  deleteSession,
  findLineageForUser,
  findOrCreateUser,
  findSessionUser,
  newToken,
  normaliseEmail,
  renewSession,
  userHasLineage,
} from "@civ/db";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { GoogleClient } from "./google";
import type { Mailer } from "./mailer";

declare module "fastify" {
  interface FastifyRequest {
    /** The signed-in user, or null. Set for every request by the session hook. */
    user: SignedInUser | null;
  }
}

export interface AuthDeps {
  db: Database;
  /**
   * Public address of the web app, with no trailing slash. Every link and
   * redirect is built from it. It never comes from a request header, which a
   * caller could forge to point a sign-in link at their own site.
   */
  appUrl: string | null;
  /** Null switches email sign-in off. */
  mailer: Mailer | null;
  /** Null switches Google sign-in off. */
  google: GoogleClient | null;
  /**
   * The email addresses that may open the admin window, lowercased. An address
   * is proved by signing in with it, which is the only way to hold a session.
   */
  adminEmails?: readonly string[];
  now?: () => Date;
}

const HOUR_MS = 60 * 60 * 1000;

const NOT_SIGNED_IN = { code: "NOT_SIGNED_IN", message: "Sign in to continue." } as const;

/** Every route under /api/me is private. Everything else is open to spectators. */
function isPrivatePath(url: string): boolean {
  const path = url.split("?", 1)[0] ?? "";
  return path === "/api/me" || path.startsWith("/api/me/");
}

/**
 * Guard for a route that needs a signed-in user. Routes under /api/me are already
 * covered by the session hook; use this for a private route anywhere else.
 */
export async function requireUser(request: FastifyRequest, reply: FastifyReply) {
  if (!request.user) return reply.code(401).send(NOT_SIGNED_IN);
}

/**
 * Marks a route as public on purpose: it works with or without a session, and
 * `request.user` says which. It does nothing at run time. It exists so that
 * spectator access to a route is a visible decision in the code.
 */
export async function optionalUser() {}

/**
 * Adds sign-in to the app: the session hook that sets `request.user`, and the
 * routes for emailed links, Google, sign-out and the signed-in user.
 */
export function installAuth(app: FastifyInstance, deps: AuthDeps): void {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  const admins = new Set((deps.adminEmails ?? []).map((email) => email.toLowerCase()));
  const isAdmin = (email: string | null | undefined) => !!email && admins.has(email.toLowerCase());
  const secure = deps.appUrl?.startsWith("https://") ?? true;
  const redirectUri = `${deps.appUrl}/api/auth/callback`;

  app.register(cookie);
  app.register(rateLimit, { global: false });

  // Runs once the two plugins above have loaded, so cookies are parsed before
  // the session hook reads them.
  app.after(() => {
    app.decorateRequest("user", null);

    const sessionCookieOptions = {
      httpOnly: true,
      secure,
      sameSite: "lax",
      path: "/",
    } as const;
    const sessionCookieMaxAge = AUTH.sessionTtlDays * 24 * 60 * 60;

    app.addHook("onRequest", async (request, reply) => {
      const token = request.cookies[AUTH.sessionCookie];
      request.user = token ? await findSessionUser(db, { token, now: now() }) : null;
      if (!request.user && isPrivatePath(request.url)) {
        return reply.code(401).send(NOT_SIGNED_IN);
      }
      // Playing keeps you signed in: each day's first visit pushes the session
      // back a full term, and the browser's cookie with it.
      if (request.user && token) {
        const renewed = await renewSession(db, {
          token,
          now: now(),
          ttlDays: AUTH.sessionTtlDays,
        });
        if (renewed) {
          reply.setCookie(AUTH.sessionCookie, token, {
            ...sessionCookieOptions,
            maxAge: sessionCookieMaxAge,
          });
        }
      }
    });

    const oauthCookieOptions = { ...sessionCookieOptions, path: "/api/auth" } as const;

    // Redirects stay on the address the player is using. An absolute one would
    // send someone on www., or on the host's own address, to a different site
    // that has no cookie for them, and they would look signed out.
    const toSignIn = (reply: FastifyReply, error: string) =>
      reply.redirect(`/sign-in?error=${error}`);

    /** Replaces any existing session with a new one. Returns where the player goes next. */
    async function startSession(request: FastifyRequest, reply: FastifyReply, user: SignedInUser) {
      const previous = request.cookies[AUTH.sessionCookie];
      if (previous) await deleteSession(db, previous);

      const token = await createSession(db, {
        userId: user.id,
        now: now(),
        ttlDays: AUTH.sessionTtlDays,
      });
      reply.setCookie(AUTH.sessionCookie, token, {
        ...sessionCookieOptions,
        maxAge: sessionCookieMaxAge,
      });
      reply.clearCookie(AUTH.startedCookie, sessionCookieOptions);
      return (await userHasLineage(db, user.id)) ? "/home" : "/lineage/new";
    }

    /** Signs in and sends the player onward. */
    async function signIn(request: FastifyRequest, reply: FastifyReply, user: SignedInUser) {
      const next = await startSession(request, reply, user);
      return reply.redirect(next);
    }

    // Which sign-in methods are switched on, for the sign-in page.
    app.get("/api/auth/providers", { preHandler: optionalUser }, async () => ({
      email: !!deps.mailer && !!deps.appUrl,
      google: !!deps.google && !!deps.appUrl,
    }));

    const magicLinkBody = z.strictObject({ email: z.email().max(254) });

    app.post("/api/auth/magic-link", { preHandler: optionalUser }, async (request, reply) => {
      if (!deps.mailer || !deps.appUrl) {
        return reply.code(503).send({
          code: "EMAIL_SIGN_IN_UNAVAILABLE",
          message: "Signing in by email is not set up yet.",
        });
      }
      const body = magicLinkBody.safeParse(request.body);
      if (!body.success) {
        return reply
          .code(400)
          .send({ code: "INVALID_EMAIL", message: "Enter a valid email address." });
      }
      const email = normaliseEmail(body.data.email);

      const recent = await countRecentMagicLinks(db, {
        email,
        ip: request.ip,
        since: new Date(now().getTime() - HOUR_MS),
      });
      if (Math.max(recent.byEmail, recent.byIp) >= AUTH.magicLinkMaxPerHour) {
        return reply.code(429).send({
          code: "TOO_MANY_REQUESTS",
          message: "Too many sign-in links requested. Try again in an hour.",
        });
      }

      const { token, code } = await createMagicLink(db, {
        email,
        ip: request.ip,
        now: now(),
        ttlMinutes: AUTH.magicLinkTtlMinutes,
        codeDigits: AUTH.codeDigits,
      });
      try {
        // The link opens a page with a button, not the callback itself, so an
        // email scanner that fetches the link does not use it up.
        await deps.mailer.sendMagicLink({
          to: email,
          url: `${deps.appUrl}/sign-in/confirm?token=${token}`,
          code,
          ttlMinutes: AUTH.magicLinkTtlMinutes,
        });
      } catch (error) {
        request.log.error({ err: error }, "sign-in email could not be sent");
        return reply.code(502).send({
          code: "EMAIL_NOT_SENT",
          message: "The sign-in email could not be sent. Try again in a moment.",
        });
      }

      reply.setCookie(AUTH.startedCookie, "1", {
        ...sessionCookieOptions,
        maxAge: AUTH.magicLinkTtlMinutes * 60,
      });
      // The same body whether or not this email has an account, so the form
      // cannot be used to find out who plays.
      return { status: "sent" };
    });

    const codeBody = z.strictObject({
      email: z.email().max(254),
      code: z.string().regex(new RegExp(`^\\d{${AUTH.codeDigits}}$`)),
    });

    // Signing in with the code from the email, typed into the page. On a phone
    // this keeps the player in the browser they use, rather than whichever
    // browser their email app opens links in.
    app.post(
      "/api/auth/code",
      {
        preHandler: optionalUser,
        config: { rateLimit: { max: AUTH.callbackMaxPerMinute, timeWindow: "1 minute" } },
      },
      async (request, reply) => {
        const body = codeBody.safeParse(
          typeof request.body === "object" && request.body !== null
            ? {
                ...request.body,
                // People paste codes with spaces in them.
                code: String((request.body as { code?: unknown }).code ?? "").replace(/\s/g, ""),
              }
            : request.body,
        );
        if (!body.success) {
          return reply.code(400).send({
            code: "INVALID_CODE",
            message: `Enter the ${AUTH.codeDigits}-digit code from the email.`,
          });
        }
        const email = await consumeSignInCode(db, {
          email: body.data.email,
          code: body.data.code,
          now: now(),
          maxAttempts: AUTH.codeMaxAttempts,
        });
        if (!email) {
          return reply.code(400).send({
            code: "WRONG_CODE",
            message:
              "That code is wrong or has expired. Check the newest email, or ask for a new one.",
          });
        }
        const found = await findOrCreateUser(db, { email });
        if (found.status !== "ok") {
          return reply.code(400).send({ code: "SIGN_IN_FAILED", message: "Sign-in failed." });
        }
        return { next: await startSession(request, reply, found.user) };
      },
    );

    app.get("/api/auth/google", { preHandler: optionalUser }, async (_request, reply) => {
      if (!deps.google || !deps.appUrl) return toSignIn(reply, "google_unavailable");

      const state = newToken();
      const codeVerifier = newToken();
      const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
      reply.setCookie(AUTH.oauthCookie, `${state}.${codeVerifier}`, {
        ...oauthCookieOptions,
        maxAge: AUTH.oauthTtlMinutes * 60,
      });
      return reply.redirect(deps.google.authorizationUrl({ state, codeChallenge, redirectUri }));
    });

    const callbackQuery = z.object({
      token: z.string().min(1).optional(),
      code: z.string().min(1).optional(),
      state: z.string().min(1).optional(),
    });

    app.get(
      "/api/auth/callback",
      {
        preHandler: optionalUser,
        config: {
          rateLimit: { max: AUTH.callbackMaxPerMinute, timeWindow: "1 minute" },
        },
      },
      async (request, reply) => {
        if (!deps.appUrl) return reply.code(503).send({ code: "SIGN_IN_UNAVAILABLE" });
        const query = callbackQuery.safeParse(request.query);
        if (!query.success) return toSignIn(reply, "failed");
        const { token, code, state } = query.data;

        // An emailed link.
        if (token) {
          const email = await consumeMagicLink(db, { token, now: now() });
          if (!email) return toSignIn(reply, "expired");
          const found = await findOrCreateUser(db, { email });
          if (found.status !== "ok") return toSignIn(reply, "failed");
          return signIn(request, reply, found.user);
        }

        // Coming back from Google.
        if (code && state && deps.google) {
          const [expectedState, codeVerifier] = (request.cookies[AUTH.oauthCookie] ?? "").split(
            ".",
          );
          reply.clearCookie(AUTH.oauthCookie, oauthCookieOptions);
          if (!expectedState || !codeVerifier || expectedState !== state) {
            return toSignIn(reply, "failed");
          }
          let profile;
          try {
            profile = await deps.google.fetchProfile({ code, codeVerifier, redirectUri });
          } catch (error) {
            request.log.error({ err: error }, "Google sign-in failed");
            return toSignIn(reply, "failed");
          }
          // An unverified address could belong to someone else.
          if (!profile.emailVerified) return toSignIn(reply, "failed");
          const found = await findOrCreateUser(db, { email: profile.email, googleId: profile.sub });
          if (found.status !== "ok") return toSignIn(reply, "failed");
          return signIn(request, reply, found.user);
        }

        return toSignIn(reply, "failed");
      },
    );

    // Called from the browser about once a day. The pages themselves ask who is
    // signed in from the web server, where a renewed cookie cannot reach the
    // browser, so this makes sure the browser's copy is renewed too.
    app.post("/api/auth/renew", { preHandler: optionalUser }, async (request, reply) => {
      const token = request.cookies[AUTH.sessionCookie];
      if (!request.user || !token) return reply.code(401).send(NOT_SIGNED_IN);
      reply.setCookie(AUTH.sessionCookie, token, {
        ...sessionCookieOptions,
        maxAge: sessionCookieMaxAge,
      });
      return { status: "renewed" };
    });

    app.post("/api/auth/signout", { preHandler: optionalUser }, async (request, reply) => {
      const token = request.cookies[AUTH.sessionCookie];
      if (token) await deleteSession(db, token);
      reply.clearCookie(AUTH.sessionCookie, sessionCookieOptions);
      return { status: "signed_out" };
    });

    // Deletes the caller's account for good. The body must say so in words, so a
    // stray request cannot do it. See deleteAccount for what goes and what stays.
    app.delete("/api/me", async (request, reply) => {
      const body = z
        .strictObject({ confirm: z.literal("delete my account") })
        .safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({
          code: "CONFIRMATION_REQUIRED",
          message: 'Send {"confirm": "delete my account"} to delete the account.',
        });
      }
      await deleteAccount(db, { userId: request.user!.id, now: now() });
      reply.clearCookie(AUTH.sessionCookie, sessionCookieOptions);
      request.log.info({ event: "account.deleted" }, "account deleted");
      return { status: "deleted" };
    });

    // Private by its path: the session hook has already returned 401 if nobody is signed in.
    app.get("/api/me", async (request) => {
      const user = request.user!;
      const lineage = await findLineageForUser(db, user.id);
      return {
        email: user.email,
        hasLineage: !!lineage,
        lineage: lineage ? { name: lineage.name } : null,
        // Present only for an admin, so nobody else's answer hints that it exists.
        ...(isAdmin(user.email) ? { admin: true } : {}),
      };
    });

    // The owner's numbers: people, computer-run lineages, skipped turns. To
    // anyone else this route does not exist.
    app.get("/api/me/admin/stats", async (request, reply) => {
      if (!isAdmin(request.user!.email)) {
        return reply.code(404).send({ code: "NOT_FOUND", message: "Nothing here." });
      }
      reply.header("cache-control", "no-store");
      return loadAdminStats(db, now());
    });
  });
}
