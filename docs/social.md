# Lineage cards, following, the live feed, search, rankings and guesses

Everything here is public or belongs to one reader alone. None of it holds an action, a
dilemma answer, gold or an email address, and a computer-run lineage holds no record.

## The public lineage card

`GET /api/lineages/:id` is open to everyone. It sends the lineage's name, its present
life (years lived, region, the name and level of its one skill) and its running record:
lives, longest life, eras witnessed, die-offs survived, goals completed, discoveries and
projects contributed to. A lineage with no living character has no region or skill;
`standing` says `waiting` or `dead`. A removed lineage is not found.

For a signed-in reader the card adds `viewer`: whether the lineage is their own and
whether they follow it. Nobody is told who follows them.

The card is a window on the world view. `/lineages/:id` opens it there.

## Following

`POST /api/lineages/:id/follow` and `DELETE /api/lineages/:id/follow` need a sign-in
(401 without). Both can be repeated without harm: a follow is one row in `follows`.
A player's own lineage is refused (400). Following gives no access to anything that is
not already public. It only adds news of that lineage to the follower's live feed.

## Reporting

`POST /api/lineages/:id/report` takes a `reason` of 1 to 500 letters and needs a sign-in.
It writes one row in `lineage_reports` with status `open`. A second report from the same
player about the same lineage, while the first is open, returns the first. More than five
reports in an hour from one player are refused (429). Open reports are listed in the
admin window, with the latest reasons, and nowhere else.

Lineage names are also checked when they are chosen: the family-safe filter in
`packages/config` and the ruleset's blocked list.

## The live feed

`GET /api/events` is a stream of server-sent events, open to everyone.

| Event           | When                                                  | Carries                                                                                    |
| --------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `hello`         | First, at once                                        | `server_now`, `signed_in`                                                                  |
| `chronicle`     | Once a year is saved, one for each entry of that year | The entry, exactly as `GET /api/chronicle` sends it. Its event id is the entry's id.       |
| `followed`      | After the year's entries, to a signed-in reader       | A death of a followed lineage (name, cause, age), or the public record of one still living |
| `year-resolved` | After those                                           | `year`, `next_year`                                                                        |
| `world-ended`   | With the last year of a world                         | `last_year`                                                                                |

- Events are sent only after the year's transaction has committed. The worker announces
  a year through Postgres `NOTIFY` (channel `year_resolved`), which Postgres delivers on
  commit; the API then reads the year's chronicle entries once and sends them to every
  open stream.
- A reader who drops and comes back sends `Last-Event-ID` (the browser does this by
  itself). The stream then begins with the entries written since, in order, 200 at most.
- A year with more than 500 entries sends the first 500 and a `chronicle-more` event.
  The chronicle itself always has them all.
- A keep-alive comment goes out every 25 seconds.

On screen, the feed in the world view shows entries as they arrive, counts single deaths
and discoveries without listing each, and gives a follower one line for each lineage they
follow. It says when the connection is lost and catches up when it is back.

## Search

`GET /api/search?q=&type=` is public. `q` needs at least two letters (400 otherwise).
`type` is `lineages`, `projects` or `monuments`; left out, all three are searched.

- **Lineages** by name, whatever the case. Names that start with the text come first.
  Twenty at most. Each has `link: /lineages/:id`. A removed or anonymised lineage is
  never found. A trigram index on the lowered name keeps this quick.
- **Projects** of the world being lived, by what they are or the region they stand in:
  `id`, `type`, `region_id`, `region_name`, `state`.
- **Monuments** by region, by the event they remember, or by year: `link: /monuments/:id`,
  which opens the monument in the Chronicle window.

One address may search thirty times a minute (429 after that).

## Rankings

`GET /api/rankings?filter=&scope=&worldId=&limit=` is public.

`filter` is one of `oldest_living`, `longest_life`, `most_discoveries`, `most_lives`,
`most_eras_witnessed`, `most_die_offs_survived`, `most_goals`. `kind` is still read as an
older name for `filter`.

`scope` is `world` (the default: lineages that have lived in the world being lived, or in
`worldId`) or `all_worlds`. Each row has `lineage_id`, `lineage_name`, `value`,
`region_id` (null when the lineage has nobody living) and `world_number` (the world it
lives in or last lived in). Ten rows unless `limit` asks for more; a hundred at most.

The figures are each lineage's own running record, which spans worlds. In scope `world`
the list is narrowed to that world's lineages; the figures are not recounted for it.

## Guesses from the line, and foresight

Someone waiting to be born may make one guess each game year.

`POST /api/me/prediction` takes `kind` and `answer` (true for "it will happen").

| `kind`                  | The question                                                               | Settled                                                   |
| ----------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------- |
| `die_off_this_year`     | Will there be a die-off in the year now being lived?                       | When that year resolves                                   |
| `era_advance_within_10` | Will the civilization reach a new era within ten years, counting this one? | The moment it does, or when the tenth year passes without |

It answers 201 with the guess; 409 for a second guess in the same game year; 403 for a
player with a living character or one who is not in the line; 401 signed out.

A guess is settled inside the year's transaction, after the chronicle is written, from
the chronicle's own entries for that year. A right guess adds foresight to the guesser's
place in the line, as a **share of the line**: `foresight.perYearPrediction` (1%) or
`foresight.perTenYearPrediction` (3%), never past `foresight.capPerLife` (20%) in one
wait. All three are placeholders.

A share is what is stored; the places it is worth are worked out against the line as it
stands, so the same foresight is worth thirty places in a line of three thousand and one
in a line of thirty. It is rounded, but never to nothing: any foresight at all moves its
holder at least one place. That keeps a right guess worth something while few are waiting
and worth the same proportion once thousands are.

Foresight moves its holder up by those places, from the next year's births on. With no
foresight anywhere the line is exactly first in, first out. Projected birth years are
worked out again every year in that order. Being born ends the wait: the entry, its
foresight and its guesses go. A world that ends takes its guesses with it.

A guess never touches a world, a character or a region. `GET /api/me/queue` carries the
reader's own foresight as a share, `places_now` (what that share is worth against today's
line), this year's guess and their earlier ones, and nobody else's. The queue screen shows
both: "Foresight: 3% of the line · 12 places today".
