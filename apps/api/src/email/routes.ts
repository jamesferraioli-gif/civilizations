import { type Database, findTurnEmail, reminderOptIn, setReminderOptIn } from "@civ/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { optionalUser } from "../auth/plugin";

/**
 * Turning the daily email on and off.
 *
 *   POST /api/email/unsubscribe   public    with the token from an email: turns it off
 *   POST /api/email/resubscribe   public    with the same token: turns it back on
 *   GET  /api/me/reminders        private   whether the caller gets it
 *   PUT  /api/me/reminders        private   turns it on or off
 *
 * The token comes from an email's links. For unsubscribing it is accepted in
 * the address as well as the body, because that is how a mail app's own
 * "unsubscribe" button sends it. It works for as long as the account exists.
 */
export interface EmailDeps {
  db: Database;
}

const token = z.string().min(20).max(200);
const tokenBody = z.object({ token }).partial();
const tokenQuery = z.object({ t: token }).partial();
const remindersBody = z.strictObject({ enabled: z.boolean() });

const UNKNOWN_LINK = { code: "UNKNOWN_LINK", message: "That link is not valid" } as const;

export function installEmail(app: FastifyInstance, deps: EmailDeps): void {
  const { db } = deps;

  // A mail app's own "unsubscribe" button posts a form, not JSON. Its body says
  // nothing that is needed (the token is in the address), so it is read as empty.
  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string" },
    (_request, _body, done) => done(null, {}),
  );

  // Registered after sign-in has loaded, so the session hook runs for these routes.
  app.after(() => {
    const change = (subscribed: boolean) =>
      app.post(
        subscribed ? "/api/email/resubscribe" : "/api/email/unsubscribe",
        { preHandler: optionalUser },
        async (request, reply) => {
          const given =
            tokenBody.safeParse(request.body ?? {}).data?.token ??
            tokenQuery.safeParse(request.query).data?.t;
          const sent = given ? await findTurnEmail(db, given) : null;
          if (!sent) return reply.code(404).send(UNKNOWN_LINK);
          await setReminderOptIn(db, sent.userId, subscribed);
          return { subscribed };
        },
      );
    change(false);
    change(true);

    app.get("/api/me/reminders", async (request) => ({
      enabled: (await reminderOptIn(db, request.user!.id)) ?? false,
    }));

    app.put("/api/me/reminders", async (request, reply) => {
      const body = remindersBody.safeParse(request.body);
      if (!body.success) {
        return reply
          .code(400)
          .send({ code: "INVALID_REQUEST", message: "enabled must be true or false" });
      }
      await setReminderOptIn(db, request.user!.id, body.data.enabled);
      return { enabled: body.data.enabled };
    });
  });
}
