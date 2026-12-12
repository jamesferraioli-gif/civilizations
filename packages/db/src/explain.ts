/**
 * Why a year went the way it did, in plain sentences, from its published summary.
 *
 * The game is blind: nobody sees what anyone else chose. But the result must be
 * explainable after the fact, or a collapse feels random rather than earned. So
 * each resolved year explains itself from totals only: food grown against food
 * eaten, what hunger cost, why fewer were born, what moved stability. Never who
 * did what, never a chance, never a date.
 *
 * Old years whose summaries lack a part simply say less.
 */

interface YearSummary {
  deathsByCause?: Record<string, number>;
  tally?: {
    food?: {
      produced?: number;
      consumed?: number;
      exploreCost?: number;
      shortfall?: number;
      reserve?: number;
    };
    stability?: {
      before?: number;
      after?: number;
      changes?: Partial<Record<StabilityChange, number>>;
    };
  };
  births?: { heldBack?: "famine" | "unrest" | null };
  starvation?: { deaths?: number };
  attrition?: { fired?: string[] };
}

type StabilityChange = "hunger" | "missedTurns" | "crowding" | "surplus" | "recovery";

const PRESSURE_WORDS: Record<Exclude<StabilityChange, "recovery">, string> = {
  hunger: "hunger",
  missedTurns: "missed turns",
  crowding: "crowding",
  surplus: "hoarded food",
};

const TRIGGER_WORDS: Record<string, string> = {
  food_shortage_or_surplus: "food",
  low_stability: "unrest",
  density: "crowding",
  era_transition: "a new age",
  skill_out_of_band: "unbalanced skills",
};

const whole = (amount: number) => Math.round(amount).toLocaleString("en");
const percent = (share: number) =>
  new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 0 }).format(share);
const people = (count: number) =>
  `${count.toLocaleString("en")} ${count === 1 ? "person" : "people"}`;
const list = (items: string[]) =>
  items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

export function explainYear(raw: unknown): string[] {
  const summary = (raw ?? {}) as YearSummary;
  const reasons: string[] = [];
  const causes = summary.deathsByCause ?? {};

  // Food: the main thing players control.
  const food = summary.tally?.food;
  if (food && food.produced !== undefined && food.consumed !== undefined) {
    const needed = food.consumed + (food.exploreCost ?? 0);
    const shortfall = food.shortfall ?? 0;
    const reserve = food.reserve ?? 0;
    if (shortfall > 0) {
      reasons.push(
        `Food ran out. ${whole(food.produced)} was grown and ${whole(needed)} was needed, and the store was emptied: ${percent(shortfall / needed)} of what was needed was missing.`,
      );
    } else if (food.produced < needed) {
      reasons.push(
        `Less food was grown than eaten (${whole(food.produced)} against ${whole(needed)}). The store made up the difference, and ${whole(reserve)} is left.`,
      );
    } else {
      reasons.push(
        `Enough food was grown: ${whole(food.produced)} against ${whole(needed)} eaten. ${whole(reserve)} is in store.`,
      );
    }
  }

  const starved = summary.starvation?.deaths ?? causes.starvation ?? 0;
  if (starved > 0) reasons.push(`${people(starved)} starved because the food ran out.`);

  if (summary.births?.heldBack === "famine") {
    reasons.push("No children were born. Nobody is born into a famine.");
  } else if (summary.births?.heldBack === "unrest") {
    reasons.push("Fewer children were born, because stability was low.");
  }

  const fired = summary.attrition?.fired ?? [];
  const dieOff = causes.attrition ?? 0;
  if (fired.length > 0 && dieOff > 0) {
    const words = fired.map((trigger) => TRIGGER_WORDS[trigger] ?? trigger.replace(/_/g, " "));
    reasons.push(`A die-off brought on by ${list(words)} took ${people(dieOff)}.`);
  }

  const sick = causes.sickness ?? 0;
  if (sick > 0) reasons.push(`${people(sick)} died of sickness after missing turns.`);

  const stability = summary.tally?.stability;
  if (stability?.before !== undefined && stability.after !== undefined) {
    const before = Math.round(stability.before);
    const after = Math.round(stability.after);
    const changes = stability.changes ?? {};
    const pressures = (Object.keys(PRESSURE_WORDS) as (keyof typeof PRESSURE_WORDS)[])
      .filter((key) => (changes[key] ?? 0) < 0)
      .map((key) => `${PRESSURE_WORDS[key]} ${Math.round(changes[key]!)}`);
    if (after < before) {
      reasons.push(
        pressures.length > 0
          ? `Stability fell from ${before} to ${after}: ${list(pressures)}.`
          : `Stability fell from ${before} to ${after}.`,
      );
    } else if (after > before) {
      reasons.push(`Stability recovered from ${before} to ${after} in a calm year.`);
    }
  }

  return reasons;
}
