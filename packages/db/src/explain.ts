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
  attrition?: {
    fired?: string[];
    transition?: string;
    relief?: number;
    surplusFromWindfall?: boolean;
  };
  situation?: { kind?: string; title?: string | null; effects?: string[] };
  dilemma?: {
    title?: string;
    answers?: { a?: string; b?: string };
    counts?: { a?: number; b?: number };
    shares?: { a?: number; b?: number };
    carried?: "a" | "b" | null;
    commonGoodCarried?: boolean;
    goldPaid?: boolean;
  };
  windfall?: {
    type?: string;
    name?: string;
    endsYear?: number;
    year?: number;
    knowledge?: number;
    gold?: number;
  };
  cataclysm?: {
    name?: string;
    mitigation?: number;
    warned?: boolean;
    reserveLost?: number;
    capMultiplier?: number;
    effectYears?: number;
    buildingsDamaged?: boolean;
  };
  strangeLights?: boolean;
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

const WINDFALL_WORDS: Record<string, (years: number) => string> = {
  bumper_harvest: () => "A bumper harvest is on the way: all food grown next year is up by half.",
  mild_decade: (years) => `A mild decade has begun: die-offs will be smaller for ${years} years.`,
  baby_boom: (years) =>
    `A baby boom has begun: twice as many will be born each year for ${years} years.`,
  golden_age: (years) =>
    `A golden age has begun: for ${years} years discoveries are worth double, and a year of work pays extra gold.`,
};

/**
 * The year's situation, dilemma, windfall and what a cataclysm did beyond the
 * dead. Totals and shares only: never who answered what.
 */
function explainFortune(summary: YearSummary): string[] {
  const reasons: string[] = [];

  const card = summary.situation;
  if (card?.kind === "condition" && card.title) {
    reasons.push(
      `${card.title}: ${(card.effects ?? []).join(" ") || "the year's numbers changed."}`,
    );
  }

  const asked = summary.dilemma;
  if (asked?.counts) {
    const a = asked.counts.a ?? 0;
    const b = asked.counts.b ?? 0;
    const name = (side: "a" | "b") =>
      `"${asked.answers?.[side] ?? `Answer ${side.toUpperCase()}`}"`;
    const about = asked.title ? `${asked.title}: ` : "The dilemma: ";
    if (a + b === 0) {
      reasons.push(`${about}nobody answered, so nothing came of it.`);
    } else {
      const shares = `${percent(asked.shares?.a ?? 0)} chose ${name("a")} and ${percent(asked.shares?.b ?? 0)} chose ${name("b")}`;
      reasons.push(
        asked.carried
          ? `${about}${shares}. ${name(asked.carried)} carried, and each answer took effect in proportion.${asked.goldPaid ? " Those who chose it earned 1 extra gold." : ""}`
          : `${about}${shares}. It was a tie, so neither carried; each answer took effect in proportion.`,
      );
    }
  }

  const struck = summary.cataclysm;
  if (struck?.name) {
    const parts: string[] = [];
    if ((struck.reserveLost ?? 0) > 0)
      parts.push(`${percent(struck.reserveLost!)} of the food in store was lost`);
    if ((struck.capMultiplier ?? 1) < 1) {
      parts.push(
        `the land can hold ${percent(1 - struck.capMultiplier!)} fewer people for ${struck.effectYears ?? 1} years`,
      );
    }
    if (struck.buildingsDamaged) parts.push("what had been built was damaged");
    if (parts.length > 0) reasons.push(`The ${struck.name.toLowerCase()}: ${list(parts)}.`);
    if ((struck.mitigation ?? 0) > 0) {
      reasons.push(
        `The civilization's skills softened the ${struck.name.toLowerCase()} by ${percent(struck.mitigation!)}.`,
      );
    }
    if (struck.warned) reasons.push("Some had the skill to see it coming, and fewer died for it.");
  }
  if (summary.strangeLights) {
    reasons.push("Strange lights were seen in the sky for several nights. Nothing came of it.");
  }

  const luck = summary.windfall;
  if (luck?.type) {
    const years = (luck.endsYear ?? 0) - (luck.year ?? luck.endsYear ?? 0);
    if (luck.type === "great_discovery") {
      reasons.push(`A great discovery: knowledge jumped by ${whole(luck.knowledge ?? 0)} at once.`);
    } else if (luck.type === "rich_find") {
      reasons.push(`A rich find: everyone alive was paid ${whole(luck.gold ?? 0)} gold.`);
    } else {
      reasons.push(WINDFALL_WORDS[luck.type]?.(years) ?? `${luck.name ?? "A windfall"} came.`);
    }
  }
  if ((summary.attrition?.relief ?? 1) < 1 && (summary.attrition?.fired?.length ?? 0) > 0) {
    reasons.push("The mild decade made the die-off smaller than it would have been.");
  }
  if (summary.attrition?.surplusFromWindfall) {
    reasons.push(
      "Good fortune is swelling the civilization: more than it can keep up is itself a risk.",
    );
  }
  return reasons;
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

  reasons.push(...explainFortune(summary));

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
