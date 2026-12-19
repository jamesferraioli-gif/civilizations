import type { SituationDef } from "./schema";

/**
 * The deck as a sheet, one row a card, for the founder's review. Generated
 * from the deck itself, so the sheet and the game can never disagree: see
 * docs/situation-deck.csv and the test that keeps it in step.
 */

export const SHEET_COLUMNS = [
  "key",
  "era",
  "kind",
  "title",
  "body",
  "answer_a",
  "answer_b",
  "common_good",
  "food_mult",
  "work_mult",
  "explore_chance_mult",
  "rest_risk_mult",
  "a_pop_cap",
  "a_plague_risk",
  "a_food",
  "a_stability",
  "b_pop_cap",
  "b_plague_risk",
  "b_food",
  "b_stability",
] as const;

const cell = (value: string | number | null | undefined): string => {
  if (value === null || value === undefined) return "";
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** One card as a row, in the order of SHEET_COLUMNS. */
export function sheetRow(card: SituationDef): string[] {
  const sides = card.effect.dilemmaEffect;
  // Which answer is for the common good, spelt out: the other favours personal safety.
  const good = sides ? (sides.commonGood === "a" ? "A" : "B") : null;
  const side = (effect: NonNullable<typeof sides>["a"] | undefined) => [
    effect?.popCapDelta,
    effect?.plagueRiskDelta,
    effect?.foodDelta,
    effect?.stabilityDelta,
  ];
  return [
    card.key,
    card.era,
    card.kind,
    card.title,
    card.body,
    card.answerA,
    card.answerB,
    good,
    card.effect.foodMult,
    card.effect.workMult,
    card.effect.exploreChanceMult,
    card.effect.restRiskMult,
    ...side(sides?.a),
    ...side(sides?.b),
  ].map(cell);
}

/** The whole deck as CSV text, with a header row. */
export function deckCsv(deck: readonly SituationDef[]): string {
  const lines = [SHEET_COLUMNS.join(","), ...deck.map((card) => sheetRow(card).join(","))];
  return `${lines.join("\n")}\n`;
}
