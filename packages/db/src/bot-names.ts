import { isOffensiveLineageName } from "@civ/config";
import type { Rng } from "@civ/rules";

/**
 * Names for computer-run lineages. They are meant to read like the names people
 * give their own lineages: a place, a family, a made-up word, a pair of words.
 * Every name keeps to the rules a player's name must: 3 to 24 characters, plain
 * letters, digits, spaces, apostrophes and hyphens.
 */

const FIRST = [
  "Oak",
  "Ash",
  "Stone",
  "River",
  "Wolf",
  "Elder",
  "Thorn",
  "Amber",
  "Iron",
  "Moss",
  "Raven",
  "Hazel",
  "Flint",
  "Marsh",
  "Birch",
  "Storm",
  "Silver",
  "Wren",
  "Fox",
  "Dawn",
  "Frost",
  "Briar",
  "Cedar",
  "Ember",
  "Gold",
  "Heath",
  "Lark",
  "Mist",
  "North",
  "Pine",
  "Reed",
  "Sage",
  "Swift",
  "Wild",
  "Winter",
  "Black",
  "Green",
  "Grey",
  "High",
  "Long",
  "Red",
  "White",
  "Bright",
  "Clear",
  "Deep",
  "Fair",
  "Hollow",
  "Summer",
  "West",
  "East",
] as const;

const SECOND = [
  "wood",
  "field",
  "brook",
  "vale",
  "ford",
  "ridge",
  "mere",
  "holt",
  "wick",
  "crest",
  "haven",
  "moor",
  "well",
  "stead",
  "bourne",
  "dale",
  "combe",
  "shaw",
  "water",
  "hill",
  "fall",
  "gate",
  "hearth",
  "march",
  "reach",
  "run",
  "side",
  "thorne",
  "watch",
  "wind",
  "bridge",
  "cliff",
  "glen",
  "grove",
  "lake",
  "land",
  "mill",
  "mont",
  "port",
  "ton",
] as const;

const FAMILIES = [
  "Marlowe",
  "Okafor",
  "Lindqvist",
  "Tanaka",
  "Navarro",
  "Kowalski",
  "Haddad",
  "Mbeki",
  "Castellano",
  "Ivanov",
  "Nakamura",
  "Oyelaran",
  "Fitzgerald",
  "Abbasi",
  "Moreau",
  "Santoro",
  "Bergstrom",
  "Chaudhry",
  "Delgado",
  "Eriksen",
  "Fontaine",
  "Gallagher",
  "Hoang",
  "Iyer",
  "Jankowski",
  "Kimura",
  "Lombardi",
  "Mahlangu",
  "Novak",
  "Olsen",
  "Petrov",
  "Quinn",
  "Rahman",
  "Sokolov",
  "Thackeray",
  "Ueda",
  "Valdez",
  "Whitlock",
  "Yilmaz",
  "Zielinski",
  "Adeyemi",
  "Barros",
  "Coelho",
  "Drummond",
  "Eze",
  "Farrow",
  "Greaves",
  "Halloran",
  "Ishikawa",
  "Jovanovic",
  "Kessler",
  "Laurent",
  "Mendez",
  "Nyberg",
  "Ortega",
  "Pellegrini",
  "Romano",
  "Sandoval",
  "Teixeira",
  "Vasquez",
  "Wainwright",
  "Ashby",
  "Blackwell",
  "Calloway",
  "Dunmore",
  "Everhart",
  "Fairbanks",
  "Garrity",
  "Holloway",
  "Kendrick",
  "Langley",
  "Merriweather",
  "Pemberton",
  "Radcliffe",
  "Sinclair",
  "Thornton",
  "Underhill",
  "Whitaker",
  "Bianchi",
  "Dubois",
  "Fischer",
  "Hansen",
  "Jensen",
  "Keller",
  "Larsen",
  "Meyer",
  "Nilsen",
  "Richter",
  "Schmidt",
  "Weber",
] as const;

const ONSET = [
  "B",
  "D",
  "F",
  "G",
  "H",
  "J",
  "K",
  "L",
  "M",
  "N",
  "P",
  "R",
  "S",
  "T",
  "V",
  "W",
  "Z",
  "Th",
  "Sh",
  "Br",
  "Dr",
  "Tr",
  "Gr",
  "St",
  "A",
  "E",
  "O",
] as const;
const VOWEL = ["a", "e", "i", "o", "u", "a", "e", "o", "ai", "ia"] as const;
const MIDDLE = [
  "l",
  "r",
  "n",
  "m",
  "t",
  "d",
  "k",
  "s",
  "v",
  "th",
  "nd",
  "rn",
  "ll",
  "ss",
  "lm",
  "rv",
] as const;
const ENDING = ["", "", "n", "r", "s", "l", "th", "ra", "na", "ric", "wen", "dor"] as const;

const ADJECTIVES = [
  "Lucky",
  "Quiet",
  "Hungry",
  "Sleepy",
  "Brave",
  "Clever",
  "Wandering",
  "Lost",
  "Old",
  "Young",
  "Bold",
  "Gentle",
  "Patient",
  "Stubborn",
  "Merry",
  "Lonely",
  "Golden",
  "Hidden",
  "Last",
  "First",
  "Little",
  "Great",
  "Late",
  "Early",
  "Honest",
  "Restless",
] as const;
const NOUNS = [
  "Foxes",
  "Owls",
  "Stones",
  "Rivers",
  "Wolves",
  "Bears",
  "Herons",
  "Otters",
  "Farmers",
  "Hunters",
  "Wanderers",
  "Weavers",
  "Potters",
  "Fishers",
  "Shepherds",
  "Embers",
  "Acorns",
  "Sparrows",
  "Badgers",
  "Hares",
  "Crows",
  "Elk",
  "Pines",
  "Hearths",
  "Travelers",
  "Neighbors",
] as const;

const pick = <T>(rng: Rng, from: readonly T[]): T => from[rng.int(0, from.length - 1)]!;

/** One name. Not yet checked against the names already taken. */
export function botName(rng: Rng): string {
  const style = rng.next();
  if (style < 0.3) return `${pick(rng, FIRST)}${pick(rng, SECOND)}`;
  if (style < 0.55) {
    const family = pick(rng, FAMILIES);
    const form = rng.next();
    if (form < 0.4) return family;
    if (form < 0.6) return `House ${family}`;
    if (form < 0.75) return `Clan ${family}`;
    if (form < 0.9) return `${family} Family`;
    return `The ${family}s`;
  }
  if (style < 0.8) {
    const start = pick(rng, ONSET);
    // A name that opens on a vowel goes straight to its middle.
    const first = start.length === 1 && "AEO".includes(start) ? "" : pick(rng, VOWEL);
    return start + first + pick(rng, MIDDLE) + pick(rng, VOWEL) + pick(rng, ENDING);
  }
  if (style < 0.97) return `${pick(rng, ADJECTIVES)} ${pick(rng, NOUNS)}`;
  // As people do when the name they wanted was taken.
  return `${pick(rng, FIRST)}${pick(rng, SECOND)}${rng.int(2, 99)}`;
}

/**
 * `count` names, none of them in `taken` (compared without regard to case) and
 * none repeated. Names found are added to `taken`.
 */
export function botNames(rng: Rng, count: number, taken: Set<string>): string[] {
  const names: string[] = [];
  let tries = 0;
  while (names.length < count) {
    let name = botName(rng);
    // Out of fresh names: number it, as a player would.
    if (++tries > count * 20 + 200) name = `${name} ${rng.int(2, 9999)}`;
    const key = name.toLowerCase();
    if (name.length > 24 || name.length < 3 || taken.has(key)) continue;
    // Put together from syllables, a name can spell something by accident. A
    // computer-run lineage keeps to the same rule as a player's.
    if (isOffensiveLineageName(name)) continue;
    taken.add(key);
    names.push(name);
  }
  return names;
}
