import {
  type Database,
  claimTurnEmails,
  loadDashboard,
  loadSituationView,
  loadEraProgress,
  loadQueueStanding,
  loadSkillCatalogue,
  loadTurn,
  loadYearReview,
  markTurnEmails,
  openYear,
} from "@civ/db";
import type { Ruleset } from "@civ/rules";
import type { Mailer, OutgoingEmail } from "../auth/mailer";
import { ACTION_LABELS, turnAvailability } from "../turn/availability";
import { type TurnEmailInput, composeTurnEmail } from "./compose";

/**
 * Sends the daily email to everyone due one for the year now open.
 *
 * It can be called at any time, by any number of servers at once: each player
 * is claimed in the database before their email is written, so nobody gets two.
 * It is called when a year resolves, and again every few minutes in case that
 * moment was missed.
 */

/** The moves that can be made straight from the email. Learn and Migrate need a choice the email cannot offer. */
export const EMAIL_ACTIONS = ["work", "explore", "build", "rest"] as const;
export type EmailAction = (typeof EMAIL_ACTIONS)[number];

export interface TurnEmailDeps {
  db: Database;
  mailer: Mailer;
  /** The web app's address, with no slash at the end. */
  appUrl: string;
  ruleset: () => Promise<Ruleset>;
  yearDeadline: (yearStartedAt: Date) => Date;
  now?: () => Date;
  /** Told about each batch, and about anything that went wrong. */
  log?: (entry: Record<string, unknown>) => void;
  /** How many players are claimed and sent at a time. */
  batchSize?: number;
}

export interface TurnEmailRun {
  /** Why nothing was sent, when nothing was. */
  skipped: "no_world" | "year_closing" | null;
  sent: number;
  failed: number;
}

const HOUR_MS = 60 * 60 * 1000;

export async function sendTurnEmails(deps: TurnEmailDeps): Promise<TurnEmailRun> {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? (() => {});
  const run: TurnEmailRun = { skipped: null, sent: 0, failed: 0 };

  const open = await openYear(db);
  if (!open) return { ...run, skipped: "no_world" };
  const ruleset = await deps.ruleset();
  const dashboard = await loadDashboard(db, ruleset, 1);
  if (!dashboard) return { ...run, skipped: "no_world" };
  const deadline = deps.yearDeadline(dashboard.yearStartedAt);
  // Too late to ask for a move: the year is being resolved, or is about to be.
  if (dashboard.tickRunning || now().getTime() >= deadline.getTime()) {
    return { ...run, skipped: "year_closing" };
  }
  // The same for everyone, so read once.
  const [era, skills] = [await loadEraProgress(db, ruleset), await loadSkillCatalogue(db)];
  // The year's card, the same for everyone. Only what the turn screen shows before the year resolves.
  const card = await loadSituationView(db, {
    worldId: open.worldId,
    year: open.year,
    resolved: false,
  });
  const situation: TurnEmailInput["situation"] =
    card.id !== null && card.title !== null && card.body !== null
      ? {
          kind: card.kind,
          title: card.title,
          body: card.body,
          effects: card.effects,
          answers:
            card.kind === "dilemma" && card.answerA !== null && card.answerB !== null
              ? { a: card.answerA, b: card.answerB }
              : null,
        }
      : null;
  const last = dashboard.history.at(-1) ?? null;
  const world: TurnEmailInput["world"] = {
    number: dashboard.world.number,
    year: dashboard.world.year,
    era: dashboard.world.era,
  };
  const state: TurnEmailInput["state"] = {
    living: dashboard.population.living,
    cap: dashboard.population.cap,
    waiting: dashboard.queueLength,
    stability: dashboard.stability,
    knowledge: dashboard.knowledge,
    foodReserve: dashboard.foodReserve,
    warnings: dashboard.warnings.map((warning) => warning.reason),
    eraSummary: era?.summary ?? null,
    collapse: era?.collapse ? { line: era.collapse.line, margin: era.collapse.margin } : null,
  };
  const lastYear: TurnEmailInput["lastYear"] = last
    ? {
        year: last.year,
        populationStart: last.populationStart,
        births: last.births,
        deaths: last.deaths,
        populationEnd: last.populationEnd,
        deathsByCause: last.deathsByCause,
        food: last.food,
        cataclysm: last.cataclysm,
        reasons: last.reasons,
      }
    : null;

  /** One player's own part of the email. */
  const youFor = async (userId: number): Promise<TurnEmailInput["you"]> => {
    const turn = await loadTurn(db, userId);
    if (turn && turn.world.id === open.worldId) {
      const review = await loadYearReview(db, userId, null);
      const lived = review.status === "ok" && review.you.outcome === "lived" ? review.you : null;
      const offered = new Set<string>(EMAIL_ACTIONS);
      return {
        kind: "living",
        lastAction: lived
          ? {
              label: ACTION_LABELS[lived.action],
              submitted: lived.submitted,
              goldEarned: lived.goldEarned,
            }
          : null,
        newborn: !lived && !!last && turn.character.bornYear >= last.year,
        gold: turn.character.gold,
        skill: skills.find((skill) => skill.id === turn.character.skillId)?.name ?? null,
        chosen: turn.action ? ACTION_LABELS[turn.action.actionType] : null,
        defaultLabel: ACTION_LABELS[turn.character.defaultAction],
        choices: turnAvailability(turn, ruleset.births.childhoodYears, ruleset)
          .filter((entry) => entry.enabled && offered.has(entry.action_type))
          .map((entry) => ({
            actionType: entry.action_type,
            label: entry.label,
            foodNote: entry.food_note,
          })),
      };
    }
    const standing = await loadQueueStanding(db, userId, ruleset);
    const queued = standing.status === "queued" ? standing : null;
    // Died in the year just resolved: say so, once.
    const diedLastYear =
      queued?.lastLife && last && queued.lastLife.diedYear === last.year
        ? queued.lastLife.causeOfDeath
        : null;
    return {
      kind: "waiting",
      diedOf: diedLastYear,
      position: queued?.position ?? null,
      birthYear: queued?.projectedBirthYear ?? null,
    };
  };

  const hoursLeft = Math.floor((deadline.getTime() - now().getTime()) / HOUR_MS);
  for (;;) {
    const claimed = await claimTurnEmails(db, {
      worldId: open.worldId,
      year: open.year,
      limit: deps.batchSize ?? 50,
    });
    if (claimed.length === 0) break;

    const emails: OutgoingEmail[] = [];
    const ids: number[] = [];
    const unwritten: number[] = [];
    for (const recipient of claimed) {
      try {
        const email = composeTurnEmail({
          appUrl: deps.appUrl,
          token: recipient.token,
          lineageName: recipient.lineageName,
          world,
          situation,
          hoursLeft,
          lastYear,
          previousWorld: lastYear ? null : dashboard.previousWorld,
          state,
          you: await youFor(recipient.userId),
        });
        emails.push({ ...email, to: recipient.email });
        ids.push(recipient.id);
      } catch (error) {
        // One player's email failing to write must not stop everyone else's.
        unwritten.push(recipient.id);
        log({ event: "email.turn.compose_failed", error: String(error) });
      }
    }

    let accepted: boolean[];
    try {
      accepted = await deps.mailer.sendMany(emails);
    } catch (error) {
      // The provider could not be reached. These are not tried again this year.
      accepted = emails.map(() => false);
      log({ event: "email.turn.provider_unreachable", error: String(error) });
    }
    const sent = ids.filter((_, index) => accepted[index]);
    const failed = [...ids.filter((_, index) => !accepted[index]), ...unwritten];
    await markTurnEmails(db, sent, "sent", now());
    await markTurnEmails(db, failed, "failed", now());
    run.sent += sent.length;
    run.failed += failed.length;
    // Counts only: never an address.
    log({
      event: "email.turn.batch",
      world: open.number,
      year: open.year,
      sent: sent.length,
      failed: failed.length,
    });
  }
  return run;
}

/**
 * Sends when a year resolves, and checks again every few minutes. Returns a
 * function that stops it. Never throws: a failure is logged and the next check
 * tries again.
 */
export function scheduleTurnEmails(
  deps: TurnEmailDeps,
  options: {
    /** Calls back when a year has been resolved. Resolves with a function that stops listening. */
    onYearResolved: (listener: () => void) => Promise<() => unknown>;
    everyMs?: number;
    /** Reports an unexpected error. */
    reportError?: (error: unknown) => void;
  },
): () => Promise<void> {
  let running = false;
  let again = false;
  let stopped = false;
  const check = async () => {
    // One run at a time on this server. Other servers are kept apart by the claim.
    // Asked again while running: run once more afterwards, so nothing is missed.
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        try {
          await sendTurnEmails(deps);
        } catch (error) {
          (deps.log ?? (() => {}))({ event: "email.turn.failed", error: String(error) });
          options.reportError?.(error);
        }
      } while (again && !stopped);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void check(), options.everyMs ?? 5 * 60 * 1000);
  timer.unref();
  let stopListening: (() => unknown) | null = null;
  void options
    .onYearResolved(() => void check())
    .then((stop) => {
      stopListening = stop;
    })
    .catch((error: unknown) => options.reportError?.(error));
  // Once at the start: a year may have resolved while this server was down.
  void check();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await stopListening?.();
  };
}
