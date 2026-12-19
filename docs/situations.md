# Situations: conditions and dilemmas

Every year the world is dealt one card from the deck of its era. The card is the same for
everyone and is on the turn screen from the moment the year opens.

There are three kinds, about a third of years each (`situation.weights`):

- **Quiet.** Nothing changes. The card is colour only. A quiet card never says the world
  is safe: the screen calls it "No special conditions".
- **Condition.** The rules bend for that one year. Each condition names what it changes
  in plain words on the card.
- **Dilemma.** A question with two answers. Each living player may answer it with their
  action. The answers are blind.

## How a card is dealt

When a year resolves, the worker deals the card for the year that opens next
(`revealSituation` in `packages/db/src/situations.ts`), in the same transaction. The draw
uses its own seeded stream, `rngFor(seed, year, "situation.kind")` and
`"situation.card"`, so the same world, seed and year always give the same card, and
running a year again deals nothing new: `world_situations` has one row for a world and
year.

Only cards of the world's current era are drawn. The same card is never dealt twice
running for its kind (`situation.noRepeatWindow`).

A new world has no card in its first year, and a world that existed before this was
deployed has none until its next year opens. The screen says "No special conditions".

## Conditions

A condition's effect is a set of one-year multipliers, checked when the deck is seeded
(`packages/rules/src/situations/schema.ts`). Each must be between 0.25 and 3.

| Field               | What it changes                                           |
| ------------------- | --------------------------------------------------------- |
| `foodMult`          | All food grown that year                                  |
| `workMult`          | Food from the Work action only                            |
| `exploreChanceMult` | The chance that Explore finds something                   |
| `restRiskMult`      | A resting player's chance of dying in that year's die-off |

Three conditions come round in several eras:

- **Harsh winter**: less food, and resting protects more than usual.
- **Herd migration**: Work brings in more food.
- **Clear skies**: Explore is exactly twice as likely to find something.

## Dilemmas

A dilemma has two answers, A and B. One of them is for the common good and the other
favours personal safety. Which is which is in the deck sheet and is never shown to
players before they answer.

- The answer goes in with the action: `PUT /api/me/action` with `dilemma_answer: "a"` or
  `"b"`. In a year without a dilemma that field is refused with a 400.
- Nobody has to answer. Someone who does not is not counted on either side.
- No route returns anyone's answer or a running count. The split is published only when
  the year resolves, in `world_situations.dilemma_split`, and is then on the new year's
  turn screen and in the year in review.

When the year resolves, each side's effect is scaled by its share of the answers given
(`resolveDilemma` in `packages/rules/src/situations/dilemma.ts`). With 70% for A, the
world gets 70% of A's effect and 30% of B's. A side's effect can change:

| Field             | Change                                               | Lasts                       |
| ----------------- | ---------------------------------------------------- | --------------------------- |
| `foodDelta`       | Food in store, in years of eating for everyone alive | At once                     |
| `stabilityDelta`  | Stability                                            | At once                     |
| `popCapDelta`     | How many people the land can hold                    | `dilemma.effectYears` years |
| `plagueRiskDelta` | Added to the crowding and disease risk               | `dilemma.effectYears` years |

The side with more answers "carried". A tie carries nothing. If the common-good side
carried, every living player who chose it earns 1 extra gold that year (reason
`common_good`). Running the year again never pays it twice. Before gold exists
(`gold.paidFromEra`, the Agricultural era) nothing is paid, and the published split says
so (`gold_paid`).

**Strangers at the border** (Bronze Age, `e3-strangers-at-the-border`) is the model:
welcoming them raises the population cap and the plague risk; turning them away does
neither.

## The deck

The deck is `SITUATION_DECK` in `packages/rules/src/situations/catalogue.ts`: 180 cards,
4 quiet, 4 conditions and 4 dilemmas in each of the 15 eras. It is seeded into the
`situations` table on every deploy. A card taken out of the catalogue is retired, not
deleted, so old years still show it.

For review the same deck is in `docs/situation-deck.csv`, one row a card. After changing
the catalogue, run `pnpm --filter @civ/rules deck:export`; a test fails while the two
disagree. How to write a card is in `docs/situation-style-guide.md`, and what has been
reviewed is in `docs/situation-review-log.md`.

## Routes

- `GET /api/world/situation` (no sign-in needed): this year's card. With `?year=N`, a
  past year's card and, for a resolved dilemma year, its split. The split of the year
  still being played is never in it.
- `GET /api/me/turn`: the same card as `situation`, plus `last_dilemma` for the year just
  resolved.
- `GET /api/me/review`: the card of the year reviewed, and the player's own answer.
