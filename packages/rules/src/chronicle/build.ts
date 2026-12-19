import { cataclysmEvent } from "../year/cataclysm-events";
import type { YearAttrition } from "../year/attrition";
import type { YearCataclysm } from "../year/state";
import type { Ruleset } from "../ruleset/schema";

/**
 * The chronicle: the permanent public history of a world, written a year at a
 * time. This file turns a resolved year's results into entries. It is pure: it
 * reads what the year's steps already worked out and touches nothing.
 *
 * An entry never holds an action, a dilemma answer or any gold. A death says
 * who and of what; a discovery says who; a project credit says who built and
 * how much each put in as one figure, labour and gifts together.
 */

export const CHRONICLE_KINDS = [
  "era_change",
  "regression",
  "die_off",
  "cataclysm",
  "death",
  "discovery",
  "project_credit",
  "notable_life",
] as const;
export type ChronicleKind = (typeof CHRONICLE_KINDS)[number];

/** The shape of `data` for each kind of entry. Numbers are raw: the reader formats them. */
export interface ChronicleData {
  era_change: { fromEra: number; fromName: string; toEra: number; toName: string };
  regression: { fromEra: number; fromName: string; toEra: number; toName: string };
  die_off: {
    /** The triggers that fired, with what each was expected to take. */
    factors: { trigger: string; imbalance: number; expectedToll: number }[];
    expectedToll: number;
    luck: number;
    finalToll: number;
    living: number;
    deaths: number;
  };
  cataclysm: {
    type: string;
    name: string;
    tier: string;
    regionIds: number[];
    /** The share of the living it was expected to take, and how many it took of how many. */
    toll: number;
    living: number;
    deaths: number;
    effectYears: number;
  };
  death: { lineageName: string; cause: string; regionId: number; age: number };
  discovery: { lineageName: string; found: "knowledge" | "region" };
  project_credit: {
    projectId: number | null;
    type: string;
    name: string;
    regionId: number;
    /** Largest contribution first. One figure each: labour and gifts together. */
    builders: { lineageId: number; name: string; contribution: number; rank: number }[];
  };
  notable_life: {
    record: "oldest_living" | "longest_life_world" | "longest_life_ever";
    lineageName: string;
    years: number;
  };
}

export interface ChronicleEntry<K extends ChronicleKind = ChronicleKind> {
  kind: K;
  /** What the entry is about, unique within its year and kind: a rerun writes it once. */
  eventRef: string;
  /** A plain sentence, with every lineage named as it was called that year. */
  text: string;
  lineageIds: number[];
  data: ChronicleData[K];
}

/** A permanent memorial: an event that took more than the threshold of everyone alive. */
export interface Monument {
  /** The die-off or cataclysm it remembers: the same reference as its chronicle entry. */
  eventRef: string;
  regionId: number;
  /** Deaths from the event against the living before it. */
  tollPct: number;
  /** Every lineage lost to it. */
  lineageIds: number[];
}

export interface ChronicleInput {
  year: number;
  /** The era before the year and after it, with their names. */
  era: { before: number; after: number; names: ReadonlyMap<number, string> };
  attrition?: YearAttrition | null;
  cataclysm?: YearCataclysm | null;
  /** How many the cataclysm was measured against, and how many it took. */
  cataclysmCount?: { living: number; deaths: number } | null;
  /** Everyone who died this year. */
  deaths: readonly {
    characterId: number;
    lineageId: number;
    cause: string;
    regionId: number;
    age: number;
  }[];
  discoveries: readonly { characterId: number; lineageId: number; kind: "knowledge" | "region" }[];
  /** Projects finished this year, each with its roll, largest first. */
  completedProjects: readonly {
    id: number | null;
    type: string;
    name: string;
    regionId: number;
    roll: readonly { lineageId: number; total: number }[];
  }[];
  /** Records that changed hands this year. */
  notable: readonly {
    record: ChronicleData["notable_life"]["record"];
    lineageId: number;
    years: number;
  }[];
  /** Each lineage's name as it stands this year. */
  lineageNames: ReadonlyMap<number, string>;
  regionNames: ReadonlyMap<number, string>;
  /** The region a die-off is remembered in: the homeland. */
  homelandId: number;
}

/** The cause a death by die-off is recorded under. */
const DIE_OFF_CAUSE = "attrition";
export const DIE_OFF_REF = "attrition";

const CAUSE_WORDS: Record<string, string> = {
  attrition: "a die-off",
  starvation: "hunger",
  sickness: "sickness",
  neglect: "neglect",
  old_age: "old age",
  departed: "leaving the world",
};
const TRIGGER_WORDS: Record<string, string> = {
  era_transition: "the change of era",
  skill_out_of_band: "a skill out of balance",
  food_shortage_or_surplus: "food",
  density: "crowding and disease",
  low_stability: "unrest",
};
const NOTABLE_WORDS: Record<ChronicleData["notable_life"]["record"], string> = {
  oldest_living: "is now the oldest living",
  longest_life_world: "now holds the longest life this world has seen",
  longest_life_ever: "now holds the longest life of any world",
};

const percent = (share: number) => `${Math.round(share * PERCENT)}%`;
const PERCENT = 100;
const list = (words: string[]) =>
  words.length <= 1
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;

/** What a cause of death is called in a sentence. */
export function causeWords(cause: string): string {
  return (
    CAUSE_WORDS[cause] ?? cataclysmEvent(cause)?.name.toLowerCase() ?? cause.replace(/_/g, " ")
  );
}

/**
 * Every chronicle entry and monument for one resolved year. The same input
 * gives the same output, so a year run again writes nothing new.
 */
export function buildEntries(
  input: ChronicleInput,
  ruleset: Ruleset,
): { entries: ChronicleEntry[]; monuments: Monument[] } {
  const entries: ChronicleEntry[] = [];
  const monuments: Monument[] = [];
  const { year } = input;
  const nameOf = (lineageId: number) => input.lineageNames.get(lineageId) ?? "A forgotten lineage";
  const eraName = (era: number) => input.era.names.get(era) ?? `era ${era}`;
  const threshold = ruleset.chronicle.monumentThreshold;
  const lost = (cause: string) => [
    ...new Set(
      input.deaths.filter((death) => death.cause === cause).map((death) => death.lineageId),
    ),
  ];

  // Era changes and regressions.
  if (input.era.after !== input.era.before) {
    const forward = input.era.after > input.era.before;
    const data = {
      fromEra: input.era.before,
      fromName: eraName(input.era.before),
      toEra: input.era.after,
      toName: eraName(input.era.after),
    };
    entries.push({
      kind: forward ? "era_change" : "regression",
      eventRef: "era",
      text: forward
        ? `Year ${year}: the civilization entered the ${data.toName} era, leaving the ${data.fromName}.`
        : `Year ${year}: the civilization fell back from the ${data.fromName} era to the ${data.toName}.`,
      lineageIds: [],
      data,
    });
  }

  // The die-off, with the calculation behind it. The private part of the
  // record (who was weighed how, and each roll) is never copied here.
  const dieOff = input.attrition;
  if (dieOff && dieOff.factors.deaths > 0) {
    const factors = dieOff.factors.triggers.map(({ trigger, imbalance, expectedToll }) => ({
      trigger,
      imbalance,
      expectedToll,
    }));
    const { living, deaths } = dieOff.factors;
    entries.push({
      kind: "die_off",
      eventRef: DIE_OFF_REF,
      text: `Year ${year}: a die-off took ${deaths.toLocaleString("en")} of ${living.toLocaleString("en")}, brought on by ${list(factors.map((factor) => TRIGGER_WORDS[factor.trigger] ?? factor.trigger))}. Expected toll ${percent(dieOff.expectedToll)}; it took ${percent(dieOff.finalToll)}.`,
      lineageIds: [],
      data: {
        factors,
        expectedToll: dieOff.expectedToll,
        luck: dieOff.luck,
        finalToll: dieOff.finalToll,
        living,
        deaths,
      },
    });
    if (living > 0 && deaths / living > threshold) {
      monuments.push({
        eventRef: DIE_OFF_REF,
        regionId: input.homelandId,
        tollPct: deaths / living,
        lineageIds: lost(DIE_OFF_CAUSE),
      });
    }
  }

  // The cataclysm.
  const struck = input.cataclysm;
  if (struck) {
    const event = cataclysmEvent(struck.type);
    const name = event?.name ?? struck.type;
    const count = input.cataclysmCount ?? { living: 0, deaths: lost(struck.type).length };
    const where = struck.regionIds
      .map((id) => input.regionNames.get(id))
      .filter(Boolean) as string[];
    entries.push({
      kind: "cataclysm",
      eventRef: struck.type,
      text: `Year ${year}: ${name.toLowerCase()} struck${where.length > 0 ? ` ${list(where)}` : ""}, and took ${count.deaths.toLocaleString("en")}${count.living > 0 ? ` of ${count.living.toLocaleString("en")}` : ""}.`,
      lineageIds: [],
      data: {
        type: struck.type,
        name,
        tier: struck.tier,
        regionIds: [...struck.regionIds],
        toll: struck.tollPct,
        living: count.living,
        deaths: count.deaths,
        effectYears: struck.effectYears,
      },
    });
    if (count.living > 0 && count.deaths / count.living > threshold) {
      monuments.push({
        eventRef: struck.type,
        regionId: struck.regionIds[0] ?? input.homelandId,
        tollPct: count.deaths / count.living,
        lineageIds: lost(struck.type),
      });
    }
  }

  // Every death, by name.
  for (const death of input.deaths) {
    entries.push({
      kind: "death",
      eventRef: `c${death.characterId}`,
      text: `Year ${year}: ${nameOf(death.lineageId)} died of ${causeWords(death.cause)}, aged ${death.age}.`,
      lineageIds: [death.lineageId],
      data: {
        lineageName: nameOf(death.lineageId),
        cause: death.cause,
        regionId: death.regionId,
        age: death.age,
      },
    });
  }

  // Every discovery, by name.
  for (const discovery of input.discoveries) {
    entries.push({
      kind: "discovery",
      eventRef: `c${discovery.characterId}`,
      text:
        discovery.kind === "region"
          ? `Year ${year}: ${nameOf(discovery.lineageId)} found new land.`
          : `Year ${year}: ${nameOf(discovery.lineageId)} made a discovery.`,
      lineageIds: [discovery.lineageId],
      data: { lineageName: nameOf(discovery.lineageId), found: discovery.kind },
    });
  }

  // Every finished project, with its roll of builders, largest first.
  input.completedProjects.forEach((project, index) => {
    const builders = [...project.roll]
      .sort((a, b) => b.total - a.total || a.lineageId - b.lineageId)
      .map((entry, place) => ({
        lineageId: entry.lineageId,
        name: nameOf(entry.lineageId),
        contribution: entry.total,
        rank: place + 1,
      }));
    const region = input.regionNames.get(project.regionId);
    const first = builders.slice(0, FIRST_NAMED).map((builder) => builder.name);
    entries.push({
      kind: "project_credit",
      eventRef: project.id !== null ? `p${project.id}` : `new${index}`,
      text: `Year ${year}: the ${project.name} was finished${region ? ` in ${region}` : ""}. Built by ${list(first)}${builders.length > first.length ? ` and ${builders.length - first.length} more` : ""}.`,
      lineageIds: builders.map((builder) => builder.lineageId),
      data: {
        projectId: project.id,
        type: project.type,
        name: project.name,
        regionId: project.regionId,
        builders,
      },
    });
  });

  // Notable lives: written only when the record changes hands.
  for (const notable of input.notable) {
    entries.push({
      kind: "notable_life",
      eventRef: notable.record,
      text: `Year ${year}: ${nameOf(notable.lineageId)} ${NOTABLE_WORDS[notable.record]}, at ${notable.years} years.`,
      lineageIds: [notable.lineageId],
      data: {
        record: notable.record,
        lineageName: nameOf(notable.lineageId),
        years: notable.years,
      },
    });
  }

  return { entries, monuments };
}

/** How many builders a project credit names in its sentence before "and N more". */
const FIRST_NAMED = 3;

/**
 * The thousand-year record: a world that reached the year the ruleset names
 * with at least that many planets alive.
 */
export function isThousandYearRecord(
  world: { yearsLasted: number; planetsAlive: number },
  ruleset: Ruleset,
): boolean {
  const { year, planetsAlive } = ruleset.hall.thousandYear;
  return world.yearsLasted >= year && world.planetsAlive >= planetsAlive;
}
