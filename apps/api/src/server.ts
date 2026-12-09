import { loadEnv, yearDeadline } from "@civ/config";
import { checkConnection, createDb, getActiveRuleset } from "@civ/db";
import { buildApp } from "./app";
import { googleClient } from "./auth/google";
import { logMailer, resendMailer } from "./auth/mailer";

const env = loadEnv();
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
  },
  blockedLineageNames: () =>
    getActiveRuleset(db).then((active) => active.ruleset.lineage.blockedNames),
  turn: {
    childhoodYears: () =>
      getActiveRuleset(db).then((active) => active.ruleset.births.childhoodYears),
    yearDeadline: (yearStartedAt) => yearDeadline(yearStartedAt, env),
  },
  logger: true,
});

async function shutdown(signal: string) {
  app.log.info({ signal }, "shutting down");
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
