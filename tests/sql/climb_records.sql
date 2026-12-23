-- Leaderboard: best time per account, real finishes only, no private data or strangers' other rides.
begin;
-- `seconds` samples at 1 Hz with a stop in the middle, then the finish line half way through the last one.
create function pg_temp.ride(climb text, km double precision, seconds integer, ride_status text default 'completed',
  pause_s integer default 0, watts integer default 200, started timestamptz default '2026-12-23 10:00+00') returns bigint
language plpgsql as $$
declare ride bigint; route bigint; t0 constant bigint := 1790000000000;
begin
  select id into route from public.routes where user_id = auth.uid() and original_image_path = climb;
  if route is null then
    insert into public.routes (name, distance_km, elevation_gain_m, start_altitude_m, end_altitude_m, avg_grade_percent, max_grade_percent, original_image_path)
    values ('Puerto', 10, 1, 1, 1, 1, 1, climb) returning id into route;
  end if;
  insert into public.activities (route_id, route_name, started_at, ended_at, status, active_seconds, total_seconds, distance_km,
    avg_power_w, max_power_w, avg_cadence_rpm, avg_speed_kph, completed_elevation_m)
  values (route, 'Puerto', started, started, ride_status, 1, 1, km, watts, 1, 1, 1, 1) returning id into ride;
  insert into public.activity_samples (activity_id, timestamp_ms, elapsed_seconds, km, speed_kph, cadence_rpm, power_w, grade_percent, altitude_m, paused)
  select ride, t0 + i * 1000 + case when i >= seconds / 2 then pause_s * 1000 else 0 end, i + 1,
    case when i = seconds - 1 then km - 0.005 else km * i / seconds end, case when i = seconds - 1 then 36 else 10 end, 80, 1, 1, 1, false
  from generate_series(0, seconds - 1) i;
  return ride;
end $$;
create function pg_temp.expect(got text, expected text, label text) returns void language plpgsql as $$
begin
  if got is distinct from expected then raise exception 'FAILED: % expected % got %', label, expected, got; end if;
  raise notice 'ok: %', label;
end $$;

insert into auth.users (id) values ('a0000000-0000-0000-0000-00000000000a'), ('b0000000-0000-0000-0000-00000000000b'), ('c0000000-0000-0000-0000-00000000000c');
create temp table ids (label text primary key, id bigint);
grant all on ids to authenticated, anon;
\set cover '/static/lab/assets/angliru-preview.jpg'

set local role authenticated;
set local request.jwt.claim.sub = 'a0000000-0000-0000-0000-00000000000a';
insert into public.user_settings (display_name) values ('Ana');
insert into ids values ('a-best', pg_temp.ride(:'cover', 10, 30)), ('a-slow', pg_temp.ride(:'cover', 10, 33)),
  ('a-rested', pg_temp.ride(:'cover', 10, 20, pause_s => 60)), ('a-short', pg_temp.ride(:'cover', 9.9, 9)),
  ('a-partial', pg_temp.ride(:'cover', 10, 9, 'partial')), ('a-no-power', pg_temp.ride(:'cover', 10, 9, watts => 0)),
  ('a-old', pg_temp.ride(:'cover', 10, 9, started => '2026-12-21 10:00+00')),
  ('a-other', pg_temp.ride('/static/lab/assets/portalet-preview.jpg', 10, 8)), ('a-personal', pg_temp.ride('data/mine.png', 10, 7));
set local request.jwt.claim.sub = 'b0000000-0000-0000-0000-00000000000b';
insert into ids values ('b-best', pg_temp.ride(:'cover', 10, 20, pause_s => 7));

select pg_temp.expect((select string_agg(concat_ws(',', place, name, is_me, seconds, finished_on), ' | ' order by place) from public.climb_leaderboard(:'cover', 10)),
  '1,Ciclista ' || upper(left(md5('b0000000-0000-0000-0000-00000000000b'), 4)) || ',t,26.5,2026-12-23 | 2,Ana,f,29.5,2026-12-23', 'best finish per account, pauses included');
select pg_temp.expect((select count(*)::text from public.climb_leaderboard('data/mine.png', 10)), '0', 'personal routes have no leaderboard');
select pg_temp.expect((select concat_ws(',', g->>'seconds', jsonb_array_length(g->'times'), g->'times'->9, g->'times'->10, g->'times'->19, g->'meters'->19, g->'cadence'->0)
  from public.climb_ghost(:'cover', 10, (select id from ids where label = 'b-best')) g), '26.5,20,9.0,17.0,26.0,9995.0,80', 'ghost keeps its stops');
select pg_temp.expect((select string_agg(label, ',') from ids where label not in ('a-best', 'b-best')
  and public.climb_ghost(:'cover', 10, id) is not null), null, 'only listed rides are readable');
select pg_temp.expect((select count(*)::text from public.activities), '1', 'activities stay private');
select pg_temp.expect((select count(*)::text from public.user_settings), '0', 'settings stay private');

update public.routes set distance_km = 0.05 where user_id = auth.uid();
select pg_temp.expect((select string_agg(name, ',') from public.climb_leaderboard(:'cover', 10)), 'Ana', 'a shortened route does not count');
update public.routes set distance_km = 10 where user_id = auth.uid();
delete from public.activities where id = (select id from ids where label = 'b-best');
select pg_temp.expect((select string_agg(name, ',') from public.climb_leaderboard(:'cover', 10)), 'Ana', 'deleted rides leave the board');
do $$ begin
  perform climber_private.climb_bests('/static/lab/assets/angliru-preview.jpg', 10);
  raise exception 'FAILED: private helper is callable';
exception when insufficient_privilege then null; end $$;
do $$ begin
  insert into public.user_settings (display_name) values (repeat('x', 25));
  raise exception 'FAILED: long name accepted';
exception when check_violation then null; end $$;
-- An authenticated role without a subject must not read anything either.
set local request.jwt.claim.sub = '';
select pg_temp.expect((select count(*)::text from public.climb_leaderboard(:'cover', 10)), '0', 'no subject, no rows');
set local role anon;
do $$ begin
  perform public.climb_leaderboard('/static/lab/assets/angliru-preview.jpg', 10);
  raise exception 'FAILED: anonymous leaderboard';
exception when insufficient_privilege then null; end $$;
do $$ begin
  perform public.climb_ghost('/static/lab/assets/angliru-preview.jpg', 10, 1);
  raise exception 'FAILED: anonymous ghost';
exception when insufficient_privilege then null; end $$;
rollback;
