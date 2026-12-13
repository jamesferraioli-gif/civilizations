# Computer-run lineages

While few people are playing, the world is filled out with computer-run lineages, so that
the rules that only matter at scale (crowding, density, a tribe too large to hold
together) matter from the start. They are an operator's tool: nothing a player can see
says that they exist or which lineages they are.

Code: `packages/rules/src/bots.ts` (how many), `packages/db/src/bots.ts` (creating,
playing, removing), `packages/db/src/bot-names.ts` (names). They run only in the worker's
year resolution (`ResolveYearDeps.bots`), and when a human joins a full world.

## How many

`botTarget(humans, ruleset)`. With the starting values (`docs/ruleset.md`, `bots`):

| Human lineages | Computer-run | Total  |
| -------------- | ------------ | ------ |
| 0              | 0            | 0      |
| 1              | 99           | 100    |
| 5              | 100          | 105    |
| 10             | 200          | 210    |
| 100            | 2,000        | 2,100  |
| 476            | 9,520        | 9,996  |
| 477            | 9,523        | 10,000 |
| 5,000          | 5,000        | 10,000 |
| 10,000 or more | 0            | humans |

A human lineage counts while its account exists, whether its character is alive or
waiting. From 477 humans the total is held at 10,000: one in, one out.

The table is where the number is heading, not where it starts. Each year, before the
year resolves, a few are added (`botsToAdd`): at most a tenth more lineages than the game
already has, and never fewer than two while more are wanted. They join the back of the
queue and are born by the ordinary birth rules, normally the same night. A world of five
humans gains two a night for about two weeks, then a tenth more each night, and reaches
its 105 in about four weeks. Removing, when there are too many, is at once.

## How they play

They make no decisions. After the deadline, each living computer-run character is paired
at random with a living human character and plays that human's turn: the same action,
target and dilemma answer. If that human submitted nothing, neither does it: it plays its
default and its missed turns count up, with everything that follows from that.

So every share the rules read stays what the humans made it: food per head, turnout, the
political scales, the skill bands. One person's choice among five humans still moves a
fifth of the world. A copied action that is not possible for the one copying it (a skill
it cannot afford, say) simply does nothing, as it would for a player.

The pairing is drawn from the world's seed and the year, so a year resolved again plays
the same way. With no human alive, they submit nothing.

In every other way they are players: they eat, produce, earn gold, are chosen in die-offs
by the same scoring, die, and wait in the queue to be born again.

## Humans come first

- A human in the queue is always born before any computer-run lineage.
- A waiting human is told only how many humans are ahead.
- Records and rankings (oldest living, longest life, most lives, most discoveries) list
  humans only, and a computer-run lineage never earns a title.
- They can be found by name and seen in the world like anyone.

## Leaving

When there are more than the target, the surplus leave at once: those waiting in the
queue first, then the living, newest first. A living one's character is marked
`departed` and is gone from the world; it is not a death, is not in the year's result,
and the lineage is never queued, born or listed again (`lineages.retired_at`).

When a human joins and humans plus computer-run lineages exceed `maxTotal`, one leaves
in the same transaction as the join. Below that, the yearly sync does the adding and
removing.

Setting `bots.enabled` to false removes them all when the next year resolves.

## Seeing the numbers

The worker logs one line each year, `bots.synced`, with the number of humans, the number
of computer-run lineages, the target, and how many were created and removed.

```sql
select
  count(*) filter (where not is_bot) as humans,
  count(*) filter (where is_bot and retired_at is null) as computer_run,
  count(*) filter (where retired_at is not null) as left_the_game
from lineages;
```
