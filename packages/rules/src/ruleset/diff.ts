/** One difference between two rulesets, at a dotted path such as `risk.probabilityCap`. */
export interface RulesetChange {
  field: string;
  from: unknown;
  to: unknown;
}

type Leaves = Map<string, unknown>;

const isBranch = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function collectLeaves(value: unknown, prefix: string, leaves: Leaves): Leaves {
  if (isBranch(value)) {
    for (const key of Object.keys(value)) {
      collectLeaves(value[key], prefix ? `${prefix}.${key}` : key, leaves);
    }
  } else if (prefix) {
    leaves.set(prefix, value);
  }
  return leaves;
}

/** A list parameter counts as one value: equal when it holds the same entries in the same order. */
function sameLeaf(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return canonical(a) === canonical(b);
  return Object.is(a, b);
}

/** JSON with every object's keys in order, so the same entries always read the same. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    isBranch(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => a.localeCompare(b)))
      : inner,
  );
}

/**
 * Field-by-field differences between two rulesets, sorted by field.
 * A field present on one side only has `undefined` on the other.
 */
export function diffRulesets(from: unknown, to: unknown): RulesetChange[] {
  const before = collectLeaves(from, "", new Map());
  const after = collectLeaves(to, "", new Map());
  const fields = [...new Set([...before.keys(), ...after.keys()])].sort();

  const changes: RulesetChange[] = [];
  for (const field of fields) {
    const previous = before.get(field);
    const next = after.get(field);
    if (!sameLeaf(previous, next)) changes.push({ field, from: previous, to: next });
  }
  return changes;
}

/**
 * Fills any parameter missing from `stored` with its value from `defaults`, and
 * reports which were filled. Values already in `stored` always win. Used when a
 * part adds new parameters, so an existing world's ruleset can be brought up to
 * date as a new version without changing any number it already had.
 */
export function fillMissingParameters(
  stored: unknown,
  defaults: unknown,
): { filled: unknown; added: string[] } {
  const added: string[] = [];

  const fill = (current: unknown, fallback: unknown, prefix: string): unknown => {
    if (!isBranch(fallback)) {
      if (current === undefined) {
        added.push(prefix);
        return fallback;
      }
      return current;
    }
    const source = isBranch(current) ? current : {};
    const result: Record<string, unknown> = { ...source };
    for (const key of Object.keys(fallback)) {
      result[key] = fill(source[key], fallback[key], prefix ? `${prefix}.${key}` : key);
    }
    return result;
  };

  const filled = fill(stored, defaults, "");
  return { filled, added: added.sort() };
}
