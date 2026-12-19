-- A made-up world for looking at the world view and measuring its speed.
-- For a local or throwaway database only: it empties every game table first.
--
--   psql "$DATABASE_URL" -v people=2000 -f apps/web/scripts/perf/seed-demo-world.sql
--
-- `people` is how many living lineages to make. Four fifths live in the homeland.
\set ON_ERROR_STOP on
begin;
truncate users, lineages, worlds, regions, region_links, characters, actions, queue_entries, year_results,
  cataclysms, tick_runs, sessions, magic_link_tokens restart identity cascade;

insert into worlds (number, seed, current_year, era) values (1, 42, 60, 1);

insert into regions (world_id, name, terrain, capacity, discovered) values
  (1, 'Homeland', 'river_valley', greatest(40, (:people * 0.8 / 0.92)::int), true),
  (1, 'Far Shore', 'coast', greatest(20, (:people * 0.1 / 0.5)::int), true),
  (1, 'High Pass', 'mountain', greatest(20, (:people * 0.05 / 0.12)::int), true),
  (1, 'Long Grass', 'steppe', greatest(20, (:people * 0.05 / 0.4)::int), true),
  (1, 'Beyond the Water', 'coast', 300, false),
  (1, 'The Cold Hills', 'mountain', 300, false);

-- Where each stands on the map, and who borders whom: the homeland in the
-- middle, the others in the ring around it, in the order they were found.
update regions set map_x = 1, map_y = 0, discovered_year = 20 where id = 2;
update regions set map_x = 1, map_y = 1, discovered_year = 31 where id = 3;
update regions set map_x = 0, map_y = 1, discovered_year = 44 where id = 4;
insert into region_links (region_a_id, region_b_id) values (1, 2), (1, 3), (1, 4), (2, 3), (3, 4);

insert into users (email) select 'demo' || n || '@example.com' from generate_series(1, :people + 80) as n;
insert into lineages (user_id, name, lives, longest_life, discoveries)
  select id, 'Lineage ' || id, 1 + id % 4, 5 + id % 40, id % 7 from users;

-- The living.
insert into characters (lineage_id, world_id, region_id, born_year)
  select id, 1,
    case when id % 20 < 16 then 1 when id % 20 < 18 then 2 when id % 20 = 18 then 3 else 4 end,
    1 + (id * 7) % 58
  from lineages where id <= :people;

-- What each of the living did last year (59), so the world view has them at it.
-- One in ten missed the turn and fell back on the default.
insert into actions (character_id, year, action_type)
  select id, 59, (array['work','work','work','build','build','rest','learn','explore','migrate'])[1 + (id % 9)]
  from characters where id % 10 <> 0;

-- The dead: forty waiting in the queue, forty not.
insert into characters (lineage_id, world_id, region_id, born_year, died_year, cause_of_death)
  select id, 1, 1, 1 + id % 20, 25 + id % 30, case when id % 3 = 0 then 'plague' else 'famine' end
  from lineages where id > :people;
insert into queue_entries (lineage_id, world_id, joined_at)
  select id, 1, now() - make_interval(mins => (id % 500)::int) from lineages where id > :people + 40;

insert into year_results (world_id, year, summary, resolved_at)
  select 1, y, jsonb_build_object(
      'population', jsonb_build_object(
        'start', 100 + y * 10, 'births', 12,
        'deaths', case when y = 30 then (100 + y * 10) * 0.35 else 3 end,
        'end', 100 + y * 10 + 9),
      'deathsByCause', case when y = 30 then '{"plague": 140}'::jsonb else '{"sickness": 3}'::jsonb end),
    now() - make_interval(mins => (60 - y) * 5)
  from generate_series(1, 59) as y;

insert into cataclysms (world_id, year, tier, type, toll_pct, region_ids, effect_years) values
  (1, 30, 'major', 'plague', 0.35, '{1}', 3),
  (1, 58, 'minor', 'great_flood', 0.05, '{2}', 4);
commit;
