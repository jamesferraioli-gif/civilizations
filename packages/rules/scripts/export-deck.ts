import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { SITUATION_DECK, deckCsv } from "../src/index";

// Writes the situation deck out as a sheet for review: docs/situation-deck.csv.
// Run it after changing packages/rules/src/situations/catalogue.ts. A test fails
// while the sheet and the deck disagree.
const target = join(import.meta.dirname, "../../../docs/situation-deck.csv");
writeFileSync(target, deckCsv(SITUATION_DECK));
console.log(`Wrote ${SITUATION_DECK.length} cards to docs/situation-deck.csv`);
