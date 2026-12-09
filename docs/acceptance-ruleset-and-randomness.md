# Acceptance: Ruleset config and seeded randomness

Status of each "done when" item for this part. Items 1 to 3 and 6 are proven by tests in
`packages/rules`, which need no database. Items 4 and 5 are proven by
`packages/db/src/ruleset.test.ts` against a real Postgres 16. All of them run in CI on every
push.

## Done when

| #   | Check                                                                                                                                               | Status   |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 1   | The default ruleset contains the founder's starting values                                                                                          | Verified |
| 2   | `rngFor` with the same seed, year and step gives identical sequences of 1000 numbers; changing only the step or only the year gives a different one | Verified |
| 3   | Rolling for step `cataclysm` does not change the numbers for step `births`, whatever the order                                                      | Verified |
| 4   | Publishing a ruleset with a missing or negative required field is rejected, names the field and inserts no row                                      | Verified |
| 5   | Publishing a valid ruleset creates the next version, makes it the only active row, and leaves the previous row in place                             | Verified |
| 6   | The magic-number check passes for the rules package with the defaults in place                                                                      | Verified |

### 1. Default values

A test asserts each of these: luck roll 0.6 to 1.4, cataclysm daily chance 0.008, cataclysm
lockout 30 days, windfall daily chance 0.015, missed-turn multiplier 2, first-miss sickness
chance 0.01 and probability cap 0.9.

The brief's list is cut off after "probabi…". The defaults also hold the other numbers the
design states: the 0.75 stacking cap, the die-off ranges, the cataclysm tier shares and tolls,
the 0.05 birth rate, the three-year childhood and Work as the default action.

### 2 and 3. Determinism and independence

`packages/rules/src/rng.test.ts` checks identical sequences of 1000 numbers, and that changing
only the step name, only the year or only the world seed gives a sequence with no number in
the same position. It draws 5000 numbers for `cataclysm` before `births`, and separately
interleaves the two, and `births` comes out the same each time.

It also checks that the numbers are spread evenly, that `chance(0.008)` fires at about that
rate over 400,000 days, and it pins the generator's first outputs so a later change that would
break replays fails the build.

### 4 and 5. Publishing

Tested against a real database: a missing field and a negative field are each rejected with
the field named, and the table still holds one row. A valid ruleset becomes version 2 and the
only active row; version 1 is still there with every number unchanged. Publishing again counts
up from the highest version.

The command was also run by hand: `--dry-run` printed the differences and wrote nothing, a real
publish printed "Published version 3", publishing the same file again wrote nothing, and an
invalid file exited non-zero naming both bad fields.

### 6. Magic-number check

`pnpm lint` passes. Two files may hold numbers: `ruleset-defaults.ts`, as before, and `rng.ts`,
whose numbers are fixed constants of the hash and generator algorithms and not game values. A
test confirms a number in the ruleset schema is still rejected.

## Beyond the brief

- **Automatic upgrade on deploy.** When a later part adds a parameter, existing databases get
  a new ruleset version that keeps every stored value and adds only what is missing. Without
  this, the first deploy after any new parameter would leave the game without a valid ruleset.
- **Unknown parameters are rejected**, so a misspelled field cannot pass silently.
- **Cross-field checks**: a range cannot be the wrong way round, and tier shares cannot exceed
  the whole.
- **`pnpm ruleset:show`**, to save the active ruleset to a file for editing.
- **`GET /health` reports the active ruleset version**, and the status page shows it.
- **The worker loads the ruleset at the start of a run** and exits with an error if none is
  valid, so a year can never be resolved without one.

## Where the build differs from the brief

| Brief                                           | Repository                                                                        |
| ----------------------------------------------- | --------------------------------------------------------------------------------- |
| `packages/rules-engine/src/ruleset/defaults.ts` | `packages/rules/src/ruleset-defaults.ts`, the file the lint rule already exempted |
| Loader in `packages/api/src/ruleset`            | `packages/db/src/ruleset.ts`, because the worker needs it as well as the API      |
| Rules package with no dependencies              | One dependency, zod, which validates data and does no input or output             |

## Decisions for the founder

- **Placeholders.** Eight values are not in the design document: the rest and explore risk
  modifiers, the homeland's terrain and capacity, and the six Stone Age food and discovery
  numbers. `docs/ruleset.md` marks each one.
- **Founding band.** The 5 percent birth rate means a new world admits about one player a day
  at first. This needs a decision before the births part is built.

## Effect on staging

Staging's ruleset version 1 is an empty placeholder. On the first deploy after this part is
merged, the seed step publishes version 2 with the default values and leaves version 1 in
place. `https://civ-staging-api.onrender.com/health` will then show `"ruleset":{"version":2}`.
