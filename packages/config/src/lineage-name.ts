import { z } from "zod";

/**
 * The rules for a lineage name. One definition, used by the naming page for its
 * live hints and by the API for the check that counts.
 *
 * The character set is deliberately narrow: plain letters and digits only. Free
 * Unicode would let look-alike characters imitate another lineage's name.
 */

export const LINEAGE_NAME_MIN = 3;
export const LINEAGE_NAME_MAX = 24;

export type LineageNameRule =
  "too_short" | "too_long" | "invalid_characters" | "needs_letter" | "blocked";

export const LINEAGE_NAME_MESSAGES: Record<LineageNameRule, string> = {
  too_short: `Use at least ${LINEAGE_NAME_MIN} characters.`,
  too_long: `Use at most ${LINEAGE_NAME_MAX} characters.`,
  invalid_characters: "Use only letters, digits, spaces, apostrophes and hyphens.",
  needs_letter: "Include at least one letter.",
  blocked: "That name is not allowed. Choose another.",
};

/**
 * Tidies what was typed into the form a name is stored in: no spaces at either
 * end, single spaces inside, and a plain apostrophe in place of the curly one
 * phone keyboards insert.
 */
export function normaliseLineageName(raw: string): string {
  return raw.replace(/[‘’]/g, "'").trim().replace(/\s+/g, " ");
}

/** Every rule the name breaks, in the order the page lists them. Empty means valid. */
export function lineageNameProblems(
  raw: string,
  blockedNames: readonly string[] = [],
): LineageNameRule[] {
  const name = normaliseLineageName(raw);
  const problems: LineageNameRule[] = [];
  if (name.length < LINEAGE_NAME_MIN) problems.push("too_short");
  if (name.length > LINEAGE_NAME_MAX) problems.push("too_long");
  if (!/^[A-Za-z0-9 '-]*$/.test(name)) problems.push("invalid_characters");
  if (!/[A-Za-z]/.test(name)) problems.push("needs_letter");
  if (isBlockedLineageName(name, blockedNames)) problems.push("blocked");
  return problems;
}

/**
 * True when the whole name, or any one word of it, is on the blocked list.
 * Whole words only, so a blocked word does not catch innocent names that merely
 * contain its letters.
 */
export function isBlockedLineageName(name: string, blockedNames: readonly string[]): boolean {
  if (blockedNames.length === 0) return false;
  const blocked = new Set(blockedNames.map((entry) => normaliseLineageName(entry).toLowerCase()));
  const lower = normaliseLineageName(name).toLowerCase();
  if (blocked.has(lower)) return true;
  return lower.split(/[ '-]+/).some((word) => blocked.has(word));
}

/**
 * Zod schema for the request body's name. Its output is the tidied name. The
 * first rule broken is reported, with the rule's id in `params.rule`.
 */
export function lineageNameSchema(blockedNames: readonly string[] = []) {
  return z.string().transform((raw, context) => {
    const [rule] = lineageNameProblems(raw, blockedNames);
    if (rule) {
      context.addIssue({
        code: "custom",
        message: LINEAGE_NAME_MESSAGES[rule],
        params: { rule },
      });
      return z.NEVER;
    }
    return normaliseLineageName(raw);
  });
}
