/**
 * The daily email as a designed page.
 *
 * Mail apps are far stricter than browsers: no stylesheets that can be relied
 * on, no flexbox or grid, and Outlook draws with Word. So the layout is tables
 * with widths in the markup, every style is inline, colours are given as
 * attributes as well as styles, and nothing depends on an image or a web font.
 * It reads at 320 pixels wide and stops growing at 600.
 *
 * Pure: it draws what it is given and decides nothing about what to say.
 */

export interface EmailStat {
  label: string;
  value: string;
  /** A smaller line under the value. */
  note?: string;
  /** 0 to 1: draws a bar under the value. */
  bar?: number;
  /** health: green, amber or red by how full. plain: one colour, for a measure that is neither good nor bad. */
  barTone?: "health" | "plain";
}

export interface EmailNotice {
  tone: "warning" | "danger" | "calm";
  title: string;
  text: string;
}

export interface EmailMove {
  label: string;
  note: string;
  href: string;
}

export interface TurnEmailView {
  /** Shown beside the subject in the inbox, and hidden in the email itself. */
  preheader: string;
  /** Small line over the title: "World 3 · the Agricultural era". */
  kicker: string;
  /** "Year 61". */
  title: string;
  /** "Ferraioli, a new year is open." */
  greeting: string;
  /** The year's card. Null when none was dealt. */
  situation?: {
    /** "This year's dilemma". */
    heading: string;
    title: string;
    body: string;
    /** What a condition changes. */
    effects: string[];
    /** A dilemma's two answers. They are shown, not linked: the answer is picked on the move's page. */
    answers: { a: string; b: string } | null;
    /** A closing line: how to answer, or that nothing changes. */
    note: string | null;
  } | null;
  recap: {
    heading: string;
    /** Why the year went as it did, a sentence each. */
    reasons: string[];
    /** The year in four numbers. Empty when there was no year. */
    figures: EmailStat[];
    /** Smaller lines under the figures: deaths by cause, food. */
    details: string[];
  };
  world: { heading: string; stats: EmailStat[]; lines: string[]; notices: EmailNotice[] };
  you: { heading: string; lines: string[] };
  /** The moves, for a living player. Null for one waiting to be born. */
  move: {
    heading: string;
    intro: string;
    moves: EmailMove[];
    /** "Moves for year 61 close in about 9 hours." */
    closing: string;
  } | null;
  gameUrl: string;
  /** What the link to the game says when there are moves above it. */
  gameLine: string;
  footnote: string;
  unsubscribeUrl: string;
}

const C = {
  page: "#f5f5f4",
  card: "#ffffff",
  ink: "#1c1917",
  soft: "#57534e",
  muted: "#78716c",
  line: "#e7e5e4",
  tile: "#fafaf9",
  dark: "#1c1917",
  onDark: "#fafaf9",
  onDarkSoft: "#d6d3d1",
  accent: "#d97706",
  good: "#15803d",
  warnBg: "#fffbeb",
  warnLine: "#f59e0b",
  warnInk: "#92400e",
  dangerBg: "#fef2f2",
  dangerLine: "#dc2626",
  dangerInk: "#991b1b",
} as const;

const SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const SERIF = "Georgia, 'Times New Roman', Times, serif";

const escape = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const table = (inner: string, style = "") =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse: separate; ${style}">${inner}</table>`;

/** A section's small capital heading. */
const heading = (words: string) =>
  `<tr><td style="padding: 28px 24px 10px; font-family: ${SANS}; font-size: 12px; line-height: 16px; font-weight: 700; letter-spacing: 1.2px; text-transform: uppercase; color: ${C.accent};">${escape(words)}</td></tr>`;

const paragraph = (line: string, colour: string = C.ink) =>
  `<tr><td style="padding: 0 24px 8px; font-family: ${SANS}; font-size: 16px; line-height: 24px; color: ${colour};">${escape(line)}</td></tr>`;

const small = (line: string) =>
  `<tr><td style="padding: 0 24px 6px; font-family: ${SANS}; font-size: 14px; line-height: 20px; color: ${C.soft};">${escape(line)}</td></tr>`;

/** A filled bar, as two table cells, since nothing else draws one everywhere. */
function bar(share: number, tone: "health" | "plain"): string {
  const filled = Math.round(Math.min(Math.max(share, 0), 1) * 100);
  const colour =
    tone === "plain" ? C.soft : filled >= 60 ? C.good : filled >= 30 ? C.warnLine : C.dangerLine;
  const cell = (width: number, fill: string) =>
    width > 0
      ? `<td width="${width}%" height="6" bgcolor="${fill}" style="height: 6px; line-height: 6px; font-size: 0; background: ${fill};">&nbsp;</td>`
      : "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top: 8px;"><tr>${cell(filled, colour)}${cell(100 - filled, C.line)}</tr></table>`;
}

function tile(stat: EmailStat): string {
  return `<td width="50%" valign="top" style="padding: 4px;">${table(
    `<tr><td bgcolor="${C.tile}" style="padding: 12px 14px; background: ${C.tile}; border: 1px solid ${C.line}; border-radius: 10px;">
      <div style="font-family: ${SANS}; font-size: 12px; line-height: 16px; color: ${C.muted};">${escape(stat.label)}</div>
      <div style="font-family: ${SERIF}; font-size: 24px; line-height: 30px; font-weight: 700; color: ${C.ink};">${escape(stat.value)}</div>
      ${stat.note ? `<div style="font-family: ${SANS}; font-size: 12px; line-height: 16px; color: ${C.muted};">${escape(stat.note)}</div>` : ""}
      ${stat.bar === undefined ? "" : bar(stat.bar, stat.barTone ?? "health")}
    </td></tr>`,
  )}</td>`;
}

/** Tiles two to a row: narrow enough for a phone, and Outlook cannot wrap them itself. */
function tiles(stats: readonly EmailStat[]): string {
  if (stats.length === 0) return "";
  const rows: string[] = [];
  for (let index = 0; index < stats.length; index += 2) {
    const pair = stats.slice(index, index + 2);
    rows.push(
      `<tr>${pair.map(tile).join("")}${pair.length === 1 ? '<td width="50%" style="padding: 4px;">&nbsp;</td>' : ""}</tr>`,
    );
  }
  return `<tr><td style="padding: 2px 20px 8px;">${table(rows.join(""))}</td></tr>`;
}

function notice(entry: EmailNotice): string {
  const tones = {
    warning: [C.warnBg, C.warnLine, C.warnInk],
    danger: [C.dangerBg, C.dangerLine, C.dangerInk],
    calm: [C.tile, C.line, C.soft],
  } as const;
  const [fill, edge, ink] = tones[entry.tone];
  return `<tr><td style="padding: 4px 24px;">${table(
    `<tr>
      <td width="4" bgcolor="${edge}" style="width: 4px; background: ${edge}; border-radius: 4px 0 0 4px; font-size: 0; line-height: 0;">&nbsp;</td>
      <td bgcolor="${fill}" style="padding: 10px 14px; background: ${fill}; border-radius: 0 8px 8px 0; font-family: ${SANS}; font-size: 14px; line-height: 20px; color: ${ink};"><strong>${escape(entry.title)}</strong> ${escape(entry.text)}</td>
    </tr>`,
  )}</td></tr>`;
}

/** A button that is a real link in every mail app: the whole cell is coloured, the link fills it. */
function moveButton(move: EmailMove): string {
  const href = escape(move.href);
  return `<tr><td style="padding: 5px 24px;">${table(
    `<tr><td bgcolor="${C.dark}" style="background: ${C.dark}; border-radius: 10px;">
      <a href="${href}" style="display: block; padding: 14px 18px; text-decoration: none; font-family: ${SANS};">
        <span style="display: block; font-size: 17px; line-height: 22px; font-weight: 700; color: ${C.onDark};">${escape(move.label)} <span style="color: ${C.accent};">&rarr;</span></span>
        <span style="display: block; padding-top: 2px; font-size: 13px; line-height: 18px; color: ${C.onDarkSoft};">${escape(move.note)}</span>
      </a>
    </td></tr>`,
  )}</td></tr>`;
}

/** The year's card: a bordered panel with its title, what it changes, and a dilemma's two answers. */
function situationCard(card: NonNullable<TurnEmailView["situation"]>): string {
  const answer = (words: string) =>
    `<tr><td style="padding: 4px 0;">${table(
      `<tr><td bgcolor="${C.card}" style="padding: 10px 14px; background: ${C.card}; border: 1px solid ${C.line}; border-radius: 8px; font-family: ${SANS}; font-size: 15px; line-height: 21px; font-weight: 600; color: ${C.ink};">${escape(words)}</td></tr>`,
    )}</td></tr>`;
  const inner = [
    `<tr><td style="font-family: ${SERIF}; font-size: 22px; line-height: 28px; font-weight: 700; color: ${C.ink};">${escape(card.title)}</td></tr>`,
    `<tr><td style="padding-top: 6px; font-family: ${SANS}; font-size: 16px; line-height: 24px; color: ${C.ink};">${escape(card.body)}</td></tr>`,
    ...card.effects.map(
      (effect) =>
        `<tr><td style="padding-top: 8px; font-family: ${SANS}; font-size: 15px; line-height: 21px; font-weight: 600; color: ${C.warnInk};">${escape(effect)}</td></tr>`,
    ),
    ...(card.answers
      ? [
          `<tr><td style="padding-top: 10px;">${table(answer(card.answers.a) + answer(card.answers.b))}</td></tr>`,
        ]
      : []),
    ...(card.note
      ? [
          `<tr><td style="padding-top: 8px; font-family: ${SANS}; font-size: 13px; line-height: 19px; color: ${C.soft};">${escape(card.note)}</td></tr>`,
        ]
      : []),
  ];
  return `<tr><td style="padding: 0 24px;">${table(
    `<tr><td bgcolor="${C.tile}" style="padding: 16px 18px; background: ${C.tile}; border: 1px solid ${C.line}; border-left: 4px solid ${C.accent}; border-radius: 10px;">${table(inner.join(""))}</td></tr>`,
  )}</td></tr>`;
}

const rule = `<tr><td style="padding: 20px 24px 0;"><div style="border-top: 1px solid ${C.line}; font-size: 0; line-height: 0;">&nbsp;</div></td></tr>`;

export function renderTurnEmailHtml(view: TurnEmailView): string {
  const rows: string[] = [];

  // The masthead.
  rows.push(
    `<tr><td bgcolor="${C.dark}" style="padding: 26px 24px 24px; background: ${C.dark}; border-radius: 14px 14px 0 0; border-bottom: 4px solid ${C.accent};">
      <div style="font-family: ${SANS}; font-size: 12px; line-height: 16px; font-weight: 700; letter-spacing: 2px; text-transform: uppercase; color: ${C.accent};">Civilizations</div>
      <div style="padding-top: 10px; font-family: ${SERIF}; font-size: 38px; line-height: 42px; font-weight: 700; color: ${C.onDark};">${escape(view.title)}</div>
      <div style="padding-top: 4px; font-family: ${SANS}; font-size: 14px; line-height: 20px; color: ${C.onDarkSoft};">${escape(view.kicker)}</div>
    </td></tr>`,
    `<tr><td style="padding: 22px 24px 0; font-family: ${SANS}; font-size: 17px; line-height: 25px; font-weight: 600; color: ${C.ink};">${escape(view.greeting)}</td></tr>`,
  );

  // The year's card comes before the moves: it is what the move is chosen under.
  if (view.situation) rows.push(heading(view.situation.heading), situationCard(view.situation));

  // The moves come first for a living player: it is what the email is for.
  const moves = view.move
    ? [
        heading(view.move.heading),
        paragraph(view.move.intro),
        ...view.move.moves.map(moveButton),
        `<tr><td style="padding: 10px 24px 0; font-family: ${SANS}; font-size: 14px; line-height: 20px; color: ${C.soft};">${escape(view.move.closing)} <a href="${escape(view.gameUrl)}" style="color: ${C.ink}; font-weight: 600;">Open the game</a> ${escape(view.gameLine)}</td></tr>`,
        rule,
      ]
    : [];
  rows.push(...moves);

  rows.push(heading(view.recap.heading), ...view.recap.reasons.map((line) => paragraph(line)));
  rows.push(tiles(view.recap.figures), ...view.recap.details.map(small));

  rows.push(rule, heading(view.world.heading), tiles(view.world.stats));
  rows.push(...view.world.lines.map(small), ...view.world.notices.map(notice));

  rows.push(rule, heading(view.you.heading), ...view.you.lines.map((line) => paragraph(line)));

  if (!view.move) {
    rows.push(
      `<tr><td style="padding: 14px 24px 0;">${table(
        `<tr><td bgcolor="${C.dark}" align="center" style="background: ${C.dark}; border-radius: 10px;"><a href="${escape(view.gameUrl)}" style="display: block; padding: 14px 18px; text-decoration: none; font-family: ${SANS}; font-size: 16px; line-height: 22px; font-weight: 700; color: ${C.onDark};">Open the game</a></td></tr>`,
      )}</td></tr>`,
    );
  }

  rows.push(
    `<tr><td style="padding: 28px 24px 24px;">${table(
      `<tr><td style="padding-top: 16px; border-top: 1px solid ${C.line}; font-family: ${SANS}; font-size: 12px; line-height: 18px; color: ${C.muted};">${escape(view.footnote)}<br /><a href="${escape(view.unsubscribeUrl)}" style="color: ${C.muted}; text-decoration: underline;">Stop these emails</a></td></tr>`,
    )}</td></tr>`,
  );

  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    // Drawn for a light page. Without this some mail apps recolour it in dark mode and get it wrong.
    '<meta name="color-scheme" content="light only" />',
    '<meta name="supported-color-schemes" content="light only" />',
    "<title>Civilizations</title>",
    "</head>",
    `<body bgcolor="${C.page}" style="margin: 0; padding: 0; background: ${C.page}; -webkit-text-size-adjust: 100%;">`,
    `<div style="display: none; max-height: 0; overflow: hidden; opacity: 0; color: ${C.page}; font-size: 1px; line-height: 1px;">${escape(view.preheader)}</div>`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="background: ${C.page};"><tr><td align="center" style="padding: 20px 10px;">`,
    `<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.card}" style="width: 100%; max-width: 600px; background: ${C.card}; border-radius: 14px; border: 1px solid ${C.line};">`,
    ...rows.filter(Boolean),
    "</table>",
    "</td></tr></table>",
    "</body>",
    "</html>",
  ].join("\n");
}
