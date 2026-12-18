import { ERA_TABLE } from "@civ/rules";
import type { OutgoingEmail } from "../auth/mailer";

/**
 * The daily email: what happened last year, how the world stands, where the
 * player stands, and buttons that choose this year's move.
 *
 * Pure: everything it says is passed in, and the same input always writes the
 * same email. It is written twice, as plain text and as HTML, because some mail
 * apps show only one or the other.
 *
 * It holds what the Last year window and the Dashboard show, and nothing more:
 * totals for the world, and the player's own year. Nothing about what any other
 * player chose.
 */

export interface EmailChoice {
  actionType: string;
  label: string;
  /** What the action does to the food store, in words. */
  foodNote: string;
}

export interface TurnEmailInput {
  /** The web app's address, with no slash at the end. */
  appUrl: string;
  /** The token for this email's links. */
  token: string;
  lineageName: string;
  world: { number: number; year: number; era: number };
  /** Hours until this year's moves close, rounded down. */
  hoursLeft: number;
  /** The year just resolved. Null in the first year of a world. */
  lastYear: {
    year: number;
    populationStart: number;
    births: number;
    deaths: number;
    populationEnd: number;
    deathsByCause: Record<string, number>;
    food: { produced: number; consumed: number; reserve: number } | null;
    cataclysm: { name: string } | null;
    /** Why the year went as it did, in plain sentences. */
    reasons: string[];
  } | null;
  /** Set in a new world's first year: how the one before it ended. */
  previousWorld: { number: number; yearsLasted: number; furthestEra: number; cause: string } | null;
  state: {
    living: number;
    cap: number;
    waiting: number;
    stability: { value: number; max: number };
    knowledge: number;
    foodReserve: number;
    /** Warning signs, in the Dashboard's words. */
    warnings: string[];
    /** The era section's one-line summary. */
    eraSummary: string | null;
    collapse: { line: number; margin: number } | null;
  };
  you:
    | {
        kind: "living";
        /** What they did last year. Null when they did not live through it, or it is not known. */
        lastAction: { label: string; submitted: boolean; goldEarned: number } | null;
        /** True for someone born when last year resolved: this is their first turn. */
        newborn: boolean;
        gold: number;
        skill: string | null;
        /** Their move for this year, if already chosen. */
        chosen: string | null;
        /** Played for them if they choose nothing. */
        defaultLabel: string;
        /** The moves that can be chosen straight from the email. */
        choices: EmailChoice[];
      }
    | {
        kind: "waiting";
        /** Set when their character died last year. */
        diedOf: string | null;
        /** 1 is the front of the line. Null when not in the queue. */
        position: number | null;
        /** The year they can expect to be born. Null when there is no room in sight. */
        birthYear: number | null;
      };
}

const CAUSES: Record<string, string> = {
  attrition: "a die-off",
  starvation: "hunger",
  sickness: "sickness",
  collapse: "a collapse of order",
  wipe_out: "the collapse of the civilization",
};
const causeWords = (cause: string) => CAUSES[cause] ?? cause.replace(/_/g, " ");

const whole = (value: number) => Math.round(value).toLocaleString("en");
const count = (value: number, one: string, many = `${one}s`) =>
  `${whole(value)} ${Math.round(value) === 1 ? one : many}`;

/** An era's name as it reads in a sentence: "the Bronze Age", "the Classical era". */
export function eraWords(era: number): string {
  const name = ERA_TABLE.find((row) => row.number === era)?.name ?? `era ${era}`;
  return /(Age|Present|Future|Exploration)$/.test(name) ? `the ${name}` : `the ${name} era`;
}

const escapeHtml = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** The address a button in the email opens: the page that makes the move. */
export const turnLink = (appUrl: string, token: string, actionType: string) =>
  `${appUrl}/email/turn?t=${encodeURIComponent(token)}&a=${encodeURIComponent(actionType)}`;
export const unsubscribeLink = (appUrl: string, token: string) =>
  `${appUrl}/email/unsubscribe?t=${encodeURIComponent(token)}`;
/** Where a mail app's own "unsubscribe" button posts to. */
export const oneClickUnsubscribe = (appUrl: string, token: string) =>
  `${appUrl}/api/email/unsubscribe?t=${encodeURIComponent(token)}`;

interface Section {
  heading: string;
  lines: string[];
}

function lastYearSection(input: TurnEmailInput): Section {
  const { lastYear, previousWorld } = input;
  if (!lastYear) {
    if (previousWorld) {
      return {
        heading: "A new world",
        lines: [
          `World ${previousWorld.number} is over. It lasted ${count(previousWorld.yearsLasted, "year")}, got as far as ${eraWords(previousWorld.furthestEra)}, and ended with ${causeWords(previousWorld.cause)}.`,
          `World ${input.world.number} has begun in the Stone Age, and everyone starts again.`,
        ],
      };
    }
    return {
      heading: "A new world",
      lines: [`World ${input.world.number} has begun. No year has been played yet.`],
    };
  }
  const lines = [...lastYear.reasons];
  const causes = Object.entries(lastYear.deathsByCause)
    .filter(([, deaths]) => deaths > 0)
    .sort(([, a], [, b]) => b - a)
    .map(([cause, deaths]) => `${whole(deaths)} to ${causeWords(cause)}`);
  lines.push(
    `People: ${whole(lastYear.populationStart)} at the start, ${count(lastYear.births, "birth")}, ${count(lastYear.deaths, "death")}${causes.length > 0 ? ` (${causes.join(", ")})` : ""}, ${whole(lastYear.populationEnd)} at the end.`,
  );
  if (lastYear.food) {
    lines.push(
      `Food: ${whole(lastYear.food.produced)} gathered, ${whole(lastYear.food.consumed)} eaten, ${whole(lastYear.food.reserve)} in store.`,
    );
  }
  if (lastYear.cataclysm) lines.push(`A cataclysm struck: ${lastYear.cataclysm.name}.`);
  return { heading: `What happened in year ${lastYear.year}`, lines };
}

function worldSection(input: TurnEmailInput): Section {
  const { state, world } = input;
  const lines = [
    `${count(state.living, "person", "people")} alive of the ${whole(state.cap)} the land can hold, in ${eraWords(world.era)}. ${state.waiting > 0 ? `${count(state.waiting, "is", "are")} waiting to be born.` : "Nobody is waiting to be born."}`,
    `Stability ${whole(state.stability.value)} of ${whole(state.stability.max)}. Food in store ${whole(state.foodReserve)}. Knowledge ${whole(state.knowledge)}.`,
  ];
  if (state.eraSummary) lines.push(`${state.eraSummary}.`);
  if (state.collapse) {
    lines.push(
      state.collapse.margin >= 0
        ? `Collapse line: ${count(state.collapse.line, "person", "people")}. The civilization is ${whole(state.collapse.margin)} above it.`
        : `Collapse line: ${count(state.collapse.line, "person", "people")}. The civilization is ${whole(-state.collapse.margin)} below it, and ends this year unless that changes.`,
    );
  }
  for (const warning of state.warnings) lines.push(`Warning: ${warning}.`);
  return { heading: "The world now", lines };
}

function youSection(input: TurnEmailInput): Section {
  const { you } = input;
  if (you.kind === "waiting") {
    const lines: string[] = [];
    if (you.diedOf) lines.push(`Your character died last year, of ${causeWords(you.diedOf)}.`);
    if (you.position === null) {
      lines.push("You are not in the line to be born. Open the game to join it.");
    } else {
      lines.push(
        `You are number ${whole(you.position)} in the line to be born.${you.birthYear === null ? " There is no room in sight yet." : ` You can expect to be born in year ${you.birthYear}.`}`,
      );
      lines.push("There is no move to make until then.");
    }
    return { heading: "You", lines };
  }
  const lines: string[] = [];
  if (you.lastAction) {
    lines.push(
      you.lastAction.submitted
        ? `Last year you chose ${you.lastAction.label}.`
        : `Last year you missed your turn, and ${you.lastAction.label} was played for you. Missed turns raise your risk.`,
    );
    if (you.lastAction.goldEarned !== 0) {
      lines.push(`You earned ${whole(you.lastAction.goldEarned)} gold.`);
    }
  } else if (you.newborn) {
    lines.push("You were born last year. This is your first turn.");
  }
  lines.push(
    `You have ${whole(you.gold)} gold${you.skill ? ` and the skill ${you.skill}` : " and no skill yet"}.`,
  );
  return { heading: "You", lines };
}

/** Writes one player's email. */
export function composeTurnEmail(input: TurnEmailInput): OutgoingEmail & { to: "" } {
  const { appUrl, token, world, you } = input;
  const sections = [lastYearSection(input), worldSection(input), youSection(input)];
  const game = `${appUrl}/world`;
  const unsubscribe = unsubscribeLink(appUrl, token);
  const closing =
    input.hoursLeft >= 1
      ? `Moves for year ${world.year} close in about ${count(input.hoursLeft, "hour")}.`
      : `Moves for year ${world.year} close within the hour.`;
  const living = you.kind === "living" ? you : null;

  const subject = living
    ? `Year ${world.year}: your move in Civilizations`
    : input.lastYear
      ? `Year ${input.lastYear.year} in Civilizations: what happened`
      : `A new world has begun in Civilizations`;

  // Plain text.
  const text: string[] = [
    `${input.lineageName}, year ${world.year} of world ${world.number} is open.`,
    "",
  ];
  for (const section of sections) text.push(section.heading.toUpperCase(), ...section.lines, "");
  if (living) {
    text.push(`YOUR MOVE FOR YEAR ${world.year}`);
    text.push(
      living.chosen
        ? `You have chosen ${living.chosen}. You can change it until the year closes.`
        : `Open a link to choose. If you choose nothing, ${living.defaultLabel} is played for you and it counts as a missed turn.`,
    );
    for (const choice of living.choices) {
      text.push(
        `${choice.label} (${choice.foodNote}): ${turnLink(appUrl, token, choice.actionType)}`,
      );
    }
    text.push(`To learn a skill, or see everything first: ${game}`, closing, "");
  } else {
    text.push(`Open the game: ${game}`, "");
  }
  text.push(
    "Anyone with this email can make this year's move for you, so do not forward it. It cannot sign anyone in to your account.",
    `Stop these emails: ${unsubscribe}`,
  );

  // HTML. Inline styles only: mail apps drop everything else.
  const paragraph = (line: string) => `<p style="margin: 0 0 8px;">${escapeHtml(line)}</p>`;
  const heading = (words: string) =>
    `<h2 style="font-size: 16px; margin: 24px 0 8px; color: #1c1917;">${escapeHtml(words)}</h2>`;
  const button = (choice: EmailChoice) =>
    `<tr><td style="padding: 0 0 10px;">
        <a href="${escapeHtml(turnLink(appUrl, token, choice.actionType))}" style="display: block; padding: 12px 16px; background: #1c1917; color: #fafaf9; text-decoration: none; border-radius: 8px; font-weight: 600;">${escapeHtml(choice.label)}</a>
        <div style="font-size: 13px; color: #57534e; padding: 4px 2px 0;">${escapeHtml(choice.foodNote)}</div>
      </td></tr>`;
  const html: string[] = [
    "<!doctype html>",
    "<html>",
    '  <body style="font-family: system-ui, -apple-system, Segoe UI, sans-serif; color: #1c1917; line-height: 1.5; max-width: 560px; margin: 0 auto; padding: 16px;">',
    `<p style="margin: 0 0 8px; font-size: 18px; font-weight: 600;">${escapeHtml(`${input.lineageName}, year ${world.year} of world ${world.number} is open.`)}</p>`,
  ];
  for (const section of sections)
    html.push(heading(section.heading), ...section.lines.map(paragraph));
  if (living) {
    html.push(heading(`Your move for year ${world.year}`));
    html.push(
      paragraph(
        living.chosen
          ? `You have chosen ${living.chosen}. You can change it until the year closes.`
          : `Tap one to choose it. If you choose nothing, ${living.defaultLabel} is played for you and it counts as a missed turn.`,
      ),
    );
    html.push(
      `<table role="presentation" cellpadding="0" cellspacing="0" style="width: 100%; margin: 8px 0;">${living.choices.map(button).join("")}</table>`,
    );
    html.push(
      `<p style="margin: 0 0 8px;"><a href="${escapeHtml(game)}" style="color: #1c1917;">Open the game</a> to learn a skill, or to see everything first.</p>`,
      paragraph(closing),
    );
  } else {
    html.push(
      `<p style="margin: 16px 0 8px;"><a href="${escapeHtml(game)}" style="display: inline-block; padding: 10px 16px; background: #1c1917; color: #fafaf9; text-decoration: none; border-radius: 8px; font-weight: 600;">Open the game</a></p>`,
    );
  }
  html.push(
    `<p style="margin: 24px 0 4px; font-size: 13px; color: #78716c;">Anyone with this email can make this year's move for you, so do not forward it. It cannot sign anyone in to your account.</p>`,
    `<p style="margin: 0; font-size: 13px; color: #78716c;"><a href="${escapeHtml(unsubscribe)}" style="color: #78716c;">Stop these emails</a></p>`,
    "  </body>",
    "</html>",
  );

  return {
    to: "",
    subject,
    text: text.join("\n"),
    html: html.join("\n"),
    headers: {
      // Lets a mail app offer its own "unsubscribe" button, which works in one press.
      "List-Unsubscribe": `<${oneClickUnsubscribe(appUrl, token)}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}
