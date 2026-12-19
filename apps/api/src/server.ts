import { loadEnv, yearDeadline } from "@civ/config";
import {
  YEAR_RESOLVED_CHANNEL,
  type YearResolvedEvent,
  checkConnection,
  createDb,
  getActiveRuleset,
} from "@civ/db";
import * as Sentry from "@sentry/node";
import { buildApp } from "./app";
import { googleClient } from "./auth/google";
import { logMailer, resendMailer } from "./auth/mailer";
import { scheduleTurnEmails } from "./email/send";
import { pingRedis } from "./redis-ping";

const env = loadEnv();
if (env.sentryDsn) {
  Sentry.init({
    dsn: env.sentryDsn,
    release: env.gitCommit,
    environment: env.appEnv,
    tracesSampleRate: 0,
    initialScope: { tags: { service: "api" } },
  });
}
const { db, sql, close } = createDb(env.databaseUrl);

// Email sign-in uses Resend when it is configured. Local development falls back
// to printing the link in this log. Staging and production have no fallback:
// without Resend settings, email sign-in is simply off.
const isLocal = env.appEnv === "development" || env.appEnv === "test";
const mailer = env.email
  ? resendMailer({ apiKey: env.email.resendApiKey, from: env.email.from })
  : isLocal
    ? logMailer((entry) => console.log(JSON.stringify(entry)))
    : null;

const app = buildApp({
  commit: env.gitCommit,
  checkDatabase: () => checkConnection(sql),
  // Locally there is usually no Redis running, and nothing needs one yet.
  checkRedis: isLocal ? undefined : () => pingRedis(env.redisUrl),
  reportError: env.sentryDsn
    ? (error, context) => Sentry.captureException(error, { extra: context })
    : undefined,
  opsToken: env.opsToken,
  rulesetVersion: () =>
    getActiveRuleset(db).then(
      (active) => active.version,
      () => null,
    ),
  auth: {
    db,
    appUrl: env.appUrl,
    mailer,
    google: env.google ? googleClient(env.google) : null,
    adminEmails: env.adminEmails,
  },
  blockedLineageNames: () =>
    getActiveRuleset(db).then((active) => active.ruleset.lineage.blockedNames),
  turn: {
    rules: () =>
      getActiveRuleset(db).then(({ ruleset }) => ({
        childhoodYears: ruleset.births.childhoodYears,
        missedTurnMultiplier: ruleset.risk.missedTurnMultiplier,
      })),
    yearDeadline: (yearStartedAt) => yearDeadline(yearStartedAt, env),
  },
  world: {
    ruleset: () => getActiveRuleset(db).then((active) => active.ruleset),
    yearDeadline: (yearStartedAt) => yearDeadline(yearStartedAt, env),
  },
  events: {
    db,
    source: {
      // The worker announces a resolved year through Postgres, which delivers it
      // only once the year's transaction has committed. The client keeps one
      // connection for listening and reconnects by itself if it drops.
      subscribe: async (onYearResolved) => {
        const { unlisten } = await sql.listen(YEAR_RESOLVED_CHANNEL, (payload) => {
          try {
            onYearResolved(JSON.parse(payload) as YearResolvedEvent);
          } catch {
            // A malformed announcement is dropped. It carries nothing clients cannot refetch.
          }
        });
        return unlisten;
      },
    },
  },
  logger: true,
});

// The daily email: sent when a year resolves, with a check every few minutes in
// case that moment was missed. Off wherever there is no mailer or no address
// for the links to point at.
const stopTurnEmails =
  mailer && env.appUrl
    ? scheduleTurnEmails(
        {
          db,
          mailer,
          appUrl: env.appUrl,
          ruleset: () => getActiveRuleset(db).then((active) => active.ruleset),
          yearDeadline: (yearStartedAt) => yearDeadline(yearStartedAt, env),
          log: (entry) => app.log.info(entry),
        },
        {
          onYearResolved: async (listener) => {
            const { unlisten } = await sql.listen(YEAR_RESOLVED_CHANNEL, () => listener());
            return unlisten;
          },
          reportError: env.sentryDsn ? (error) => Sentry.captureException(error) : undefined,
        },
      )
    : null;

async function shutdown(signal: string) {
  app.log.info({ signal }, "shutting down");
  await stopTurnEmails?.();
  if (env.sentryDsn) await Sentry.flush(3000);
  await app.close();
  await close();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

try {
  await app.listen({ host: "0.0.0.0", port: env.apiPort });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
