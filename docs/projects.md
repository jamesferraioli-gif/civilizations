# Shared projects

A shared project is something the civilization builds together. Once finished it protects
or strengthens everyone. Players put labour in with the Build action, or give gold.

The rules are in `packages/rules/src/projects/`. Every number is in the ruleset under
`projectDefinitions`, and all of them are placeholders for the playtest to tune.

## The projects

| `type`              | Name              | Opens in                    | What it gives once it stands                                                                                                             |
| ------------------- | ----------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `granary`           | Granary           | Agricultural                | A larger food store. Famine and drought take fewer.                                                                                      |
| `walls`             | Walls             | Bronze Age                  | Stability each year. Unrest takes fewer.                                                                                                 |
| `aqueduct`          | Aqueduct          | Classical                   | Its region can hold more people before it is crowded.                                                                                    |
| `library`           | Library           | Classical                   | Knowledge is kept if the civilization falls back an era.                                                                                 |
| `hospital`          | Hospital          | Medieval                    | Plague takes fewer.                                                                                                                      |
| `university`        | University        | Renaissance and Exploration | Knowledge grows faster.                                                                                                                  |
| `sewers`            | Sewers            | Industrial                  | Crowding no longer spreads disease in its region.                                                                                        |
| `seed_vault`        | Seed vault        | Information                 | After an extinction-level disaster, food recovers in half the time.                                                                      |
| `planetary_defence` | Planetary defence | Present                     | A meteor is seen one to three years ahead by everyone, and takes fewer.                                                                  |
| `ark`               | Ark               | Interplanetary              | If Earth is emptied, the world carries on from its colonies. Off (`arkEnabled`) until colonies exist.                                    |
| `colony_ship`       | Colony ship       | Interstellar                | Carries settlers to another world. Opened by the Planets part, not here. Each needs `colonyShipMultiplier` times the labour of the last. |

The `type` column accepts exactly these eleven values; the database refuses any other.

## States

| `state`     | Meaning                                                                               |
| ----------- | ------------------------------------------------------------------------------------- |
| `open`      | Being built. Takes labour and gold.                                                   |
| `complete`  | Finished and kept up. Gives its whole benefit.                                        |
| `decaying`  | Finished, with too few builders to keep it up. Its benefit fades with `strength`.     |
| `ruined`    | Decayed to nothing. Gives nothing. Mends if the builders return.                      |
| `destroyed` | Lost to a cataclysm, for good. The row and its roll stay; the type may be built anew. |

`strength` runs from 0 to 1 and is how much of the benefit a finished project gives.

## How a project lives

1. **It opens** when the world is in the era it belongs to, in the homeland, sized for the
   people alive: `labourPerPerson` for each of them (never fewer than `labourFloor`).
   One standing project of a type in a region; the tick run twice opens nothing twice.
2. **Build** adds a builder's year of labour when the year resolves. A builder gathers no
   food that year. A skill counts for more, as it does everywhere. A Build may name its
   project, which must be open and in the builder's own region; with none named it goes
   to the open project there that is nearest to done. Only the final action counts.
3. **Gold** is given with `POST /api/projects/:id/donate`. It leaves through the gold
   ledger (reason `donation`), is spent for good, and moves the project forward at once
   by `goldToLabour` for each gold. Gold can go to a project and nowhere else: the
   request takes an amount and no other field.
4. **It completes** in the year its progress reaches what it needs. Every living
   character whose lineage ever put labour or gold in is credited once on their lineage
   record. **The benefit starts the next year**, so the order of the year's steps never
   changes what a replay gives.
5. **Upkeep.** Each year the share of the living whose skill has the role `builder` is
   measured (the queue is not counted). Below `minBuilderShare`, every finished project
   loses `decayStep` of strength; at or above it, each regains `recoveryStep`.
6. **Destruction.** An extinction-level cataclysm destroys every project. A lesser one
   that damages buildings (great flood, earthquake, meteor impact) may destroy each
   project where it struck, on that project's own seeded roll (`destroyChance`).

## Where each step runs

| Year step              | Handler              | What it does                                     |
| ---------------------- | -------------------- | ------------------------------------------------ |
| `tally`                | `projectLabour`      | Build labour goes in; finished projects complete |
| `eraCheck`             | `projectSpawn`       | The era's projects open                          |
| `eraCheck`             | `projectUpkeep`      | Decay or recovery, before any die-off            |
| `cataclysmAndWindfall` | `projectDestruction` | What the year's cataclysm destroyed              |

## The roll of builders

`project_contributions` holds one row for a lineage, project and year: labour from Build,
gold given. The roll is those rows added up, each lineage once, ordered by labour plus
gold, largest first, ties to the lower lineage id. It is sorted by the server and never by
the reader.

Labour from the year still being lived is left off the public roll until that year
resolves: a Build is an action, and actions are blind. Gold given this year is on it,
since a gift is not an action.

## Routes

| Route                           | Who       | What                                                                                                                     |
| ------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/projects`             | anyone    | Every project: region, progress, state, upkeep, roll                                                                     |
| `POST /api/projects/:id/donate` | signed in | Gives the caller's gold. 400 for a bad amount or a project that is not open, 403 for the dead or waiting, 401 signed out |
| `PUT /api/me/action`            | signed in | `action_type: "build"` with an optional `target_project_id`                                                              |
| `GET /api/me/turn`              | signed in | `build_targets` and the caller's own `contributions`                                                                     |
| `GET /api/world/dashboard`      | anyone    | `meteor_warning`, only while a Planetary defence has a meteor in sight                                                   |

## On screen

The Projects window on the world view (`?panel=projects`, or `/projects`) shows a card for
each project with its region, progress, upkeep and roll, and the Build and Donate
controls. The dashboard lists each standing project with how far along it is. In the 3D
world each project stands in its region as a building site, a building or a ruin.
