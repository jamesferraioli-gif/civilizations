# Writing a situation card

One page. Every card in `packages/rules/src/situations/catalogue.ts` follows it.

## Limits

- Title: 60 characters at most. No two cards in one era share a title.
- Body: 300 characters at most. Two or three plain sentences.
- Each answer to a dilemma: 80 characters at most, starting with a verb.
- Each era has at least 4 quiet cards, 4 conditions and 4 dilemmas.

## Voice

- Present tense, told from inside the civilization: "The river freezes", not "The river
  will freeze" or "Players face a frozen river".
- Plain words a twelve-year-old reads without stopping. No game terms in the body: say
  "less food comes in", not "food output is reduced by 20%". The screen adds the exact
  effect under the card.
- Describe, do not judge. A card never says which answer is right, wise, kind or selfish.
- No real nations, peoples, faiths, leaders or living persons. No present-day politics.
  History is the guide, and any answer can turn out well or badly.

## Fit the era

Nothing may appear before its time. No metal before the Bronze Age, no coin before the
Iron Age, no print before the Renaissance, no engines before the Industrial era, no
networks before the Information era. When unsure, leave it out. The era list is
`docs/era-tuning.md`.

## Quiet cards

Colour only. They change nothing and must not promise anything: never "all is well",
"a safe year" or "nothing to fear". A die-off can come in a quiet year.

## Conditions

- Say what is happening in the world, and let the reader see who gains: "Those who work
  the herds will eat well."
- One or two effects, each between a quarter and three times normal. Most are within 30%.
- Harsh winter, Herd migration and Clear skies keep their names in every era they appear.

## Dilemmas

- Two answers a reasonable person could give. If one is plainly foolish, rewrite it.
- One answer is for the common good: it costs the one who gives it, or risks something,
  for the sake of everyone. The other favours personal safety: it protects what there is.
  Mark which in the deck (`commonGood`). Vary whether it is A or B, so players cannot
  learn the pattern.
- Both sides have a real effect or a real absence of one. "Turn them away" doing nothing
  is a fair effect.
- The common-good answer is not always the one that helps the world most that year.

## Before a card ships

1. Run `pnpm --filter @civ/rules test`: the limits, counts and duplicate titles are tested.
2. Run `pnpm --filter @civ/rules deck:export` and commit the sheet.
3. Add a line to `docs/situation-review-log.md`.
