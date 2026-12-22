-- Same cases as tests/test_ride_effort.py, plus account isolation.
begin;
create function pg_temp.check_effort(blocks integer[], since_s bigint, expected text, label text) returns void
language plpgsql as $$
declare ride bigint; got text; start constant bigint := 1790000000000;
begin
  delete from public.activities;
  insert into public.activities (route_name, started_at, ended_at, status, active_seconds, total_seconds, distance_km,
    avg_power_w, max_power_w, avg_cadence_rpm, avg_speed_kph, completed_elevation_m, route_id)
  values ('Angliru', to_timestamp(start / 1000), to_timestamp(start / 1000 + 300000), 'completed', 1, 1, 1, 1, 1, 1, 1, 1,
    (select id from public.routes limit 1)) returning id into ride;
  for i in 1 .. array_length(blocks, 1) loop
    insert into public.activity_samples (activity_id, timestamp_ms, elapsed_seconds, km, speed_kph, cadence_rpm,
      power_w, grade_percent, altitude_m, paused)
    select ride, start + s * 1000, 1, 1, 1, 1, blocks[i][3], 1, 1, false
    from generate_series(blocks[i][1], blocks[i][1] + blocks[i][2] - 1) s;
  end loop;
  select concat_ws(',', (ended_ms - start) / 1000, minutes, power_w, ftp_w) into got
  from public.best_ride_effort(case when since_s > 0 then start + since_s * 1000 else 0 end) where activity_id = ride;
  if got is distinct from expected then raise exception 'FAILED: % expected % got %', label, expected, got; end if;
  raise notice 'ok: %', label;
end $$;

insert into auth.users (id) values ('a0000000-0000-0000-0000-000000000009'), ('b0000000-0000-0000-0000-000000000009');
set local role authenticated;
set local request.jwt.claim.sub = 'a0000000-0000-0000-0000-000000000009';
insert into public.routes (name, distance_km, elevation_gain_m, start_altitude_m, end_altitude_m, avg_grade_percent, max_grade_percent)
values ('Angliru', 12, 1200, 300, 1500, 10, 23);

select pg_temp.check_effort(array[[0,900,300]], 0, null, 'too short');
select pg_temp.check_effort(array[[0,3000,240],[3100,500,240]], 0, '3599,60,233,233', 'hour with a late gap');
select pg_temp.check_effort(array[[0,900,260],[259200,900,260]], 0, null, 'resumed days later');
select pg_temp.check_effort(array[[0,1199,200],[1199,1,32767]], 0, '1199,20,202,191', 'spike is capped');
select pg_temp.check_effort(array[[0,1500,280]], 1000, null, 'before the last test');
select pg_temp.check_effort(array[[0,1500,300],[1500,1200,250]], 1499, '2699,20,250,238', 'after the last test');
select pg_temp.check_effort(array[[0,3600,240]], 0, '3599,60,240,240', 'steady hour');

set local request.jwt.claim.sub = 'b0000000-0000-0000-0000-000000000009';
do $$ begin
  if exists (select 1 from public.best_ride_effort(0)) then raise exception 'FAILED: another account sees the ride'; end if;
end $$;
set local role anon;
do $$ begin
  perform public.best_ride_effort(0);
  raise exception 'FAILED: unauthenticated call accepted';
exception when insufficient_privilege then null; end $$;
rollback;
