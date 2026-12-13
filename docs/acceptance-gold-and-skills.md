# Acceptance: Gold and Skills (parts 22 to 31)

Skill catalogue data (22), Gold ledger and earnings (23), Learn action and childhood rule
(24), Skill effects on output and resilience (25), Adoption shares and safe bands (26),
Explore discoveries and risk payoffs (27), Personal goals engine (28), Lineage record and
titles (29), Skill, goals and profile screens (30), Gold and skill tests (31).

`docs/TEST_MATRIX.md` maps each founder rule to its tests. `docs/skills-catalogue.md` lists
every skill, with the decisions made here for review.

## What depends on parts not built yet

The world cannot leave the Stone Age until eras exist (parts 42 and 43). Until then:

- **Farming is the only skill that can be learned**, and it is free. It doubles the food a
  worker grows. If too many switch, hunter-gatherers fall under 25% and the dashboard warns
  of it: the design's first famine trap is live.
- **Nobody earns gold**, by the design's rule. Everything gold does is built and tested in a
  world set to a later era, and starts by itself when the first era change happens.
- **Goals are drawn and tracked**, and completing one goes on the lineage's record. The 5
  gold is paid from the Agricultural era on.
- Waiting on other parts, built and tested with the input passed in: the dilemma bonus
  (part 34), Clear skies (part 32), discoveries that open land (part 53), goals and record
  for finished projects (parts 48 to 50), era changes for "eras witnessed" (part 43).

## What the deploy does by itself

Checked by taking a database as the current release leaves it (people alive, a tuned
ruleset, the old famine odds) and deploying this one onto it:

- Migration `0009_gold-and-skills` adds the tables and columns. Nobody's data changes.
- The skill and goal catalogues are seeded.
- The active ruleset gets the 12 new parameters, and the starting values this release and
  the last one changed (skill protection, famine odds) are moved if they are still at
  their old values. A number tuned by hand is kept.
- Everyone already alive is given their three goals.

Running it again changes nothing.

## Done when

Status is **Verified** (a test proves it; see the matrix), or says what differs.

### 22. Skill catalogue data

| Check                                                                                                                                                        | Status                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| The table holds Hunting and gathering as the only Stone Age skill; Farming, Herding, Pottery and storage for Agricultural; Farming flagged gateway for era 2 | Verified                                                                                   |
| Every skill of the era table for eras 1 to 15 exists exactly once (54 skills)                                                                                | Verified                                                                                   |
| Every role is one of the four, and the seed fails on any other                                                                                               | Verified. The catalogue is validated before anything is written, and the table has a check |
| Farming and Hunting and gathering cost 0; every other skill costs 5 with upgrades 15 and 40                                                                  | Verified                                                                                   |
| Every skill has a band with min below max, inside 0 to 1, and at least one risk tag                                                                          | Verified                                                                                   |
| `GET /api/skills` returns all skills without sign-in and nothing about any player                                                                            | Verified                                                                                   |
| Warfare is tagged conflict; the founder's role examples hold                                                                                                 | Verified                                                                                   |

Differs: the seed lives in `packages/db/src/catalogue.ts` and the data in
`packages/rules/src/skills/catalogue.ts`, to match this repository's layout.

### 23. Gold ledger and earnings

| Check                                                                                           | Status                                                  |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| A Stone Age year writes no `gold_entries` row                                                   | Verified                                                |
| After the Stone Age, 1 gold for a survivor who worked or explored; none for Rest                | Verified                                                |
| A discovery adds a 10 gold entry on top of the daily 1                                          | Verified                                                |
| Work in a food deficit pays 1 extra; none without a deficit                                     | Verified                                                |
| The winning common-good side gets 1 extra; the losing side none                                 | Verified in the rules; no dilemma can arise in play yet |
| On death a `destroyed` entry of minus the balance is written and gold becomes 0; no daily entry | Verified                                                |
| No route or function moves gold between characters                                              | Verified by a scan of every route                       |

A deficit is a year that grew less food than it needed: the same test as the year in
review's "Less food was grown than eaten" line.

### 24. Learn action and childhood rule

| Check                                                                                   | Status                                                         |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Born in year 10: `CHILDHOOD` in year 12, allowed in year 13                             | Verified                                                       |
| Farming in the Stone Age costs 0 and gives level 1 to a character with no gold          | Verified                                                       |
| Another skill with 4 gold fails with `INSUFFICIENT_GOLD`; with 5 it succeeds, leaving 0 | Verified. The gold is taken when the year resolves (see below) |
| Upgrades cost 15 then 40; a further one fails with `MAX_LEVEL`                          | Verified                                                       |
| Learning a different skill replaces the old one at level 1                              | Verified                                                       |
| A later era's skill or a lost era's skill is `SKILL_NOT_AVAILABLE`                      | Verified                                                       |
| The dead and the queued get `NOT_LIVING`; each success writes a `learn_spend` entry     | Verified                                                       |

**The gold is held, not charged, until the year resolves.** The card warns that charging
when the action is chosen loses a player's gold if they then change to Work, and offers
"refund or hold". This holds: `POST /api/me/skill` sets the year's action to Learn, aimed
at the skill, and checks the player can afford it. The gold is taken and the skill changes
when the year ends, for those still alive. A double press charges once; changing your mind
costs nothing. Two more codes exist: `SKILL_ALREADY_HELD` and `SKILL_NOT_HELD`.

### 25. Skill effects on output and resilience

| Check                                                                                                       | Status                                                   |
| ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Level 3 produces more food than level 1, which produces more than no skill                                  | Verified                                                 |
| A skill from an earlier era yields less, by the ruleset's penalty, never zero                               | Verified                                                 |
| After a regression a lost era's skill gives base output only, and works again when regained, without charge | Verified in the rules; regression itself is part 45      |
| Fully prepared is about half as likely to die as unprepared, within 10%                                     | Verified over 10,000 rolls                               |
| In a flood, a flood-tagged skill gets the bonus and an untagged one does not                                | Verified                                                 |
| A reborn character has no skill and no gold and can Work on day one                                         | Verified                                                 |
| Missed turns, rest and the skill all apply, in a documented and tested order                                | Verified. The order is at the top of `skills/effects.ts` |

Added after review: **a character with no skill is hunting and gathering in every era**,
and once the Stone Age is over that is an old skill, with the same 25% loss of output.

To reach "half" without also resting, the three protection weights moved from 0.07, 0.05,
0.05 to 0.2, 0.15, 0.15. A running world picks this up on deploy (see `RULESET_RETUNES`).

### 26. Adoption shares and safe bands

| Check                                                                                                      | Status   |
| ---------------------------------------------------------------------------------------------------------- | -------- |
| 68 farmers of 100 against 20 to 60: share 0.68, above, "Farming adoption at 68%, transition risk elevated" | Verified |
| 40 of 100: inside, within range, exactly zero added risk                                                   | Verified |
| Below and above the band both add risk, growing with distance                                              | Verified |
| Bands for every skill of this era or earlier, to signed-out visitors, with nothing about any character     | Verified |
| Only the living count; zero living gives 0 without error                                                   | Verified |
| The dashboard shows one bar per skill with the band behind it; a skill outside is flagged and listed       | Verified |

The shares are stored with each resolved year and read from there, never counted live.

### 27. Explore discoveries and risk payoffs

| Check                                                                                              | Status                                                                                                    |
| -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 100,000 explorations at 2% give between 1,800 and 2,200 discoveries                                | Verified                                                                                                  |
| Under Clear skies, between 3,600 and 4,400                                                         | Verified                                                                                                  |
| Each Explore uses food whether or not anything is found                                            | Verified                                                                                                  |
| A discoverer gets 10 gold with reason `discovery`, and the year records their lineage and the year | Verified. The year's public result lists `discoveries: [{lineageId, kind}]` for the chronicle             |
| Deficit Work bonus and common-good bonus                                                           | Verified (see 23)                                                                                         |
| Rest earns no gold entry, bonuses included                                                         | Verified, with one exception: a goal completed in a year of rest is still paid, because it completes once |

### 28. Personal goals engine

| Check                                                                                                     | Status   |
| --------------------------------------------------------------------------------------------------------- | -------- |
| A birth creates exactly three different goals, from the era's goals or the general pool                   | Verified |
| "Survive 10 years" shows 4 of 10 after four years and completes on the tenth                              | Verified |
| Completion writes 5 gold with reason `goal`, sets the year, and adds one to the lineage's goals completed | Verified |
| A goal completes only once                                                                                | Verified |
| A character who dies gets no payout; completed goals stay counted                                         | Verified |
| `GET /api/me/goals`: 401 signed out, never another player's, empty for the queued                         | Verified |
| First hundred completes for the 100th and not the 101st, ties by when they submitted                      | Verified |

18 goals are seeded: 6 general, 4 each for the Stone Age, Agricultural and Bronze Age.

### 29. Lineage record and titles

| Check                                                                                   | Status                                                |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| A death after 37 years sets longest life to 37 if that is higher, and leaves it if not  | Verified                                              |
| A new era adds one to eras witnessed for every lineage alive, not the queued            | Verified                                              |
| Surviving a die-off adds one; dying in it does not                                      | Verified                                              |
| A title is awarded once, the year its threshold is first met                            | Verified                                              |
| The name and record carry across death, rebirth and a new world; gold and skills do not | Verified                                              |
| `GET /api/me/lineage` returns the record and titles; 401 signed out                     | Verified                                              |
| Longest life ever, across all worlds; oldest living character                           | Verified (`longestLifeEver`, `oldestLivingCharacter`) |

Differs: **lives are counted at birth**, as they have been since the births part, so a
player in their first life reads "1 life", not "0". The card counts at death.

### 30. Skill, goals and profile screens

These are **windows on the world view**, not pages, as decided for every screen:
**Skills** and **You** join the buttons. `/skills` and `/me` redirect to them.

| Check                                                                                                                | Status                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Every skill with its cost: 5 gold, Free for Farming, upgrades 15 then 40                                             | Verified                                                                                               |
| Ages 0 to 2 see everything disabled with "Too young to learn: N years left"; age 3 sees them enabled                 | Verified                                                                                               |
| With 4 gold the 5-gold buttons are disabled with the shortfall shown                                                 | Verified                                                                                               |
| Pressing Learn sends `POST /api/me/skill`                                                                            | Verified. The window then shows it as this year's choice; the skill and gold change when the year ends |
| The turn window shows exactly three goals with progress such as "4 / 10 years"; the review shows them too            | Verified                                                                                               |
| The profile shows the record and titles with the year earned                                                         | Verified                                                                                               |
| The public card shows region, skill, level, years lived and the record, and is fed no gold, action or dilemma answer | Verified                                                                                               |

Checked in a real browser on a phone (360 and 390 wide) and a laptop: the six buttons fit
one row, and Learn on the turn window opens Skills, asks before replacing a held skill, and
returns to the turn. Not done: Playwright tests committed to the repository.

### 31. Gold and skill tests

All seven checks are covered: see `docs/TEST_MATRIX.md`, including the changes made by hand
to prove the tests fail when a rule is broken.
