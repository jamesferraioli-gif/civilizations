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
      /** Extra food used by explorers, learners and builders. */
      effortCost?: number;
      /** What years resolved before learning and building cost food called it. */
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
  attrition?: { fired?: string[]; transition?: string };
  eraProgress?: { advanced?: { from?: string; to?: string; risk?: string } | null };
  collapse?: { collapsed?: boolean; line?: number; living?: number; recentPeak?: number };
  upkeep?: {
    yearsBelowFloor?: number;
    yearsToFall?: number;
    fell?: { from?: string; to?: string; knowledgeLost?: number } | null;
  };
  politics?: {
    structure?: { name?: string };
    strain?: { level?: string; cause?: StrainCauseLike | null };
    change?: {
      kind?: "drift" | "snap";
      from?: { name?: string };
      to?: { name?: string };
      outcome?: string;
      deaths?: number;
      worsenedBy?: string[];
      easedBy?: string[];
      cause?: StrainCauseLike | null;
    } | null;
  };
}

interface StrainCauseLike {
  scale?: string;
  side?: number;
}

/**
 * What it means for a scale to have gone too far, at each end. Plain
 * description: what is the case, with no praise or blame for either end.
 */
const STRAIN_WORDS: Record<string, { high: string; low: string }> = {
  power: {
    high: "Power had gathered in very few hands",
    low: "Power was spread so thin that nothing could be commanded",
  },
  economy: {
    high: "Almost everything was held in common",
    low: "Almost nothing was held in common",
  },
  rule: {
    high: "Order had hardened until little could change",
    low: "So little was enforced that little could be finished",
  },
};
const STRAIN_WORDS_NOW: Record<string, { high: string; low: string }> = {
  power: {
    high: "Power is gathering in very few hands",
    low: "Power is spread so thin that little can be commanded",
  },
  economy: {
    high: "Almost everything is held in common",
    low: "Almost nothing is held in common",
  },
  rule: {
    high: "Order is hardening, and little can change",
    low: "So little is enforced that little gets finished",
  },
};

/** The sentence for a strain's cause. With no scale to blame, the age has moved on. */
export function strainReason(
  cause: StrainCauseLike | null | undefined,
  tense: "now" | "then" = "now",
): string {
  const words = (tense === "now" ? STRAIN_WORDS_NOW : STRAIN_WORDS)[cause?.scale ?? ""];
  if (!words) {
    return tense === "now"
      ? "The age has left this way of ruling behind"
      : "The age had left that way of ruling behind";
  }
  return (cause?.side ?? 1) >= 0 ? words.high : words.low;
}

const SEVERITY_WORDS: Record<string, string> = {
  hunger: "hunger",
  pressure: "years of built-up pressure",
  instability: "low stability",
  weapons: "an armed population",
  timing: "troubled times",
  institutions: "strong institutions",
  turnout: "high turnout",
};

/** The sentences for a change of political structure. Empty when there was none. */
function explainPolitics(summary: YearSummary): string[] {
  const change = summary.politics?.change;
  const from = change?.from?.name;
  const to = change?.to?.name;
  if (!change || !from || !to) {
    const strain = summary.politics?.strain;
    const name = summary.politics?.structure?.name;
    if (strain?.level === "high" && name) {
      return [`The ${name} is under heavy strain. ${strainReason(strain.cause)}.`];
    }
    return [];
  }
  const why = `${strainReason(change.cause, "then")}.`;
  if (change.kind === "drift") {
    return [
      `The political structure changed without a break: ${from} gave way to ${to}. Nobody died of it. ${why}`,
    ];
  }
  const deaths = change.deaths ?? 0;
  const ending: Record<string, string> = {
    peaceful: "It was a peaceful handover, and nobody died of it.",
    unrest: `Unrest followed, and ${people(deaths)} died.`,
    civil_war: `Civil war followed, and ${people(deaths)} died.`,
    collapse: `Order collapsed, and ${people(deaths)} died.`,
  };
  const words = (keys: string[] | undefined) =>
    (keys ?? []).map((key) => SEVERITY_WORDS[key]).filter((word): word is string => !!word);
  const worse = words(change.worsenedBy);
  const eased = words(change.easedBy);
  const reasons = [
    `The political structure broke: ${from} was replaced by ${to}. ${ending[change.outcome ?? ""] ?? ""} ${why}`.replace(
      /\s+/g,
      " ",
    ),
  ];
  if (worse.length > 0 && change.outcome !== "peaceful") {
    reasons.push(`It was made worse by ${list(worse)}.`);
  }
  if (eased.length > 0) reasons.push(`It was eased by ${list(eased)}.`);
  return reasons;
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

/** An era's name as it reads in a sentence: "the Bronze Age", "the Classical era". */
function eraWords(name: string | undefined): string {
  if (!name) return "its era";
  return /(Age|Present|Future|Exploration)$/.test(name) ? `the ${name}` : `the ${name} era`;
}

export function explainYear(raw: unknown): string[] {
  const summary = (raw ?? {}) as YearSummary;
  const reasons: string[] = [];
  const causes = summary.deathsByCause ?? {};

  // Food: the main thing players control.
  const food = summary.tally?.food;
  if (food && food.produced !== undefined && food.consumed !== undefined) {
    const needed = food.consumed + (food.effortCost ?? food.exploreCost ?? 0);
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

  // A new era: the first thing anyone should know about the year.
  const entered = summary.eraProgress?.advanced;
  if (entered?.to) {
    reasons.unshift(
      `The civilization left ${eraWords(entered.from)} and entered ${eraWords(entered.to)}. Everyone produces more and more children are born while the change lasts. It will end in a die-off${entered.risk ? ` (${entered.risk.toLowerCase()})` : ""}, in a year nobody can know.`,
    );
  }

  const fired = summary.attrition?.fired ?? [];
  const dieOff = causes.attrition ?? 0;
  if (fired.length > 0 && dieOff > 0) {
    const words = fired.map((trigger) => TRIGGER_WORDS[trigger] ?? trigger.replace(/_/g, " "));
    reasons.push(`A die-off brought on by ${list(words)} took ${people(dieOff)}.`);
    // What lay behind a transition's die-off, in the era's own words.
    if (fired.includes("era_transition") && summary.attrition?.transition) {
      reasons.push(`The new era's transition is over. ${summary.attrition.transition}.`);
    }
  }

  const ended = summary.collapse;
  if (ended?.collapsed) {
    reasons.push(
      `The civilization collapsed. Only ${people(ended.living ?? 0)} were left, where it had been ${whole(ended.recentPeak ?? 0)} within memory and needed ${whole(ended.line ?? 0)} to keep going. Nobody survived. Everyone begins again in the Stone Age of a new world.`,
    );
  }

  const upkeep = summary.upkeep;
  if (upkeep?.fell?.to) {
    const lost = upkeep.fell.knowledgeLost ?? 0;
    reasons.push(
      `The civilization could not keep up ${eraWords(upkeep.fell.from)} and fell back to ${eraWords(upkeep.fell.to)}. Nobody lost a skill, but skills from the lost era do nothing until it is regained.${lost > 0 ? ` ${whole(lost)} knowledge was lost with it.` : ""}`,
    );
  } else if ((upkeep?.yearsBelowFloor ?? 0) > 0 && upkeep?.yearsToFall) {
    reasons.push(
      `The civilization is below what its era needs to keep going, for ${upkeep.yearsBelowFloor} of the ${upkeep.yearsToFall} years it takes to fall back an era.`,
    );
  }

  const sick = causes.sickness ?? 0;
  if (sick > 0) reasons.push(`${people(sick)} died of sickness after missing turns.`);

  reasons.push(...explainPolitics(summary));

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
