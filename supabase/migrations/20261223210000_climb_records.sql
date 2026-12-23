-- Records on the fixed 3D climbs. Only a chosen name, the time, the day and, for
-- the best ride of each account, clock, position and cadence leave an account.
alter table public.user_settings
  add column display_name text not null default '' check (char_length(display_name) <= 24);

create index routes_climb_cover_idx on public.routes (original_image_path)
  where original_image_path like '/static/lab/assets/%-preview.jpg';

-- The clock runs from the start to the summit. Each sample is one simulated
-- second, moving or not; longer silences (a manual pause, a lost connection)
-- count in full. Keep in step with climb_clock in app/db.py and with rideClock
-- and finishSeconds in static/lab/ghost-track.js.
create function climber_private.climb_steps(target_activity_id bigint)
returns table (starts_at double precision, km double precision, speed_kph double precision, cadence_rpm integer)
language sql stable security invoker set search_path = '' as $$
  with steps as (
    select s.*, s.timestamp_ms - lag(s.timestamp_ms) over (order by s.timestamp_ms, s.id) as gap
    from public.activity_samples s where s.activity_id = target_activity_id
  )
  select (sum(case when gap > 1500 then gap / 1000.0 else 1 end) over (order by timestamp_ms, id))::double precision - 1,
    km, speed_kph, cadence_rpm
  from steps
$$;

create function climber_private.climb_bests(cover text, km double precision)
returns table (user_id uuid, activity_id bigint, seconds numeric, ended_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  with finished as (
    select a.user_id, a.id, a.ended_at, r.distance_km
    from public.routes r
    join public.activities a on a.route_id = r.id and a.user_id = r.user_id
    where r.original_image_path = cover
      and r.original_image_path like '/static/lab/assets/%-preview.jpg'
      -- Finishing by hand also marks a ride as completed, so require the full distance.
      -- The API passes the real length `km`, since accounts can edit their own route row.
      and a.status = 'completed' and r.distance_km >= climb_bests.km - 0.0005 and a.distance_km >= r.distance_km - 0.0005
      -- Without power, or before this date, riders advanced at the trainer's wheel
      -- speed, whatever the gradient: those times can't be compared.
      and a.avg_power_w > 0 and a.started_at >= '2026-12-22 11:30+00'
  ), timed as (
    select f.user_id, f.id, f.ended_at, round((last.starts_at + least(1, greatest(0,
      case when last.speed_kph > 0 then (f.distance_km - last.km) * 3600 / last.speed_kph else 1 end)))::numeric, 1) as seconds
    from finished f
    cross join lateral (
      select * from climber_private.climb_steps(f.id) order by starts_at desc limit 1
    ) last
  )
  select distinct on (t.user_id) t.user_id, t.id, t.seconds, t.ended_at
  from timed t order by t.user_id, t.seconds, t.ended_at, t.id
$$;
revoke all on function climber_private.climb_steps(bigint) from public, anon, authenticated;
revoke all on function climber_private.climb_bests(text, double precision) from public, anon, authenticated;

create function public.climb_leaderboard(cover text, km double precision)
returns table (place integer, activity_id bigint, name text, is_me boolean, seconds numeric, finished_on date)
language sql stable security definer set search_path = '' as $$
  with ranked as (
    select b.*, row_number() over (order by b.seconds, b.ended_at, b.activity_id)::integer as place
    from climber_private.climb_bests(cover, km) b
    where auth.uid() is not null
  )
  select r.place, r.activity_id,
    -- Never fall back to the email: a stable pseudonym until the rider picks a name.
    coalesce(nullif(btrim(s.display_name), ''), 'Ciclista ' || upper(left(md5(r.user_id::text), 4))),
    r.user_id = auth.uid(), r.seconds, r.ended_at::date
  from ranked r left join public.user_settings s on s.user_id = r.user_id
  where r.place <= 50 or r.user_id = auth.uid()
  order by r.place
$$;
revoke all on function public.climb_leaderboard(text, double precision) from public, anon;
grant execute on function public.climb_leaderboard(text, double precision) to authenticated;

-- One row with arrays, so the API row limit can't cut a long climb short.
create function public.climb_ghost(cover text, km double precision, target_activity_id bigint)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'seconds', b.seconds,
    'times', jsonb_agg(round(s.starts_at::numeric, 1) order by s.starts_at),
    'meters', jsonb_agg(round((s.km * 1000)::numeric, 1) order by s.starts_at),
    'cadence', jsonb_agg(s.cadence_rpm order by s.starts_at)
  )
  from climber_private.climb_bests(cover, km) b
  cross join lateral climber_private.climb_steps(b.activity_id) s
  where auth.uid() is not null and b.activity_id = target_activity_id
  group by b.seconds
$$;
revoke all on function public.climb_ghost(text, double precision, bigint) from public, anon;
grant execute on function public.climb_ghost(text, double precision, bigint) to authenticated;
