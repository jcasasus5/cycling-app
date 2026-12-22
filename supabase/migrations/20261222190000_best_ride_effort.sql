-- Best 60 min average, or 95% of the best 20 min, over real time. Gaps count as
-- 0 W, so resuming a partial ride days later never joins separate efforts.
create or replace function public.best_ride_effort(since_ms bigint)
returns table (activity_id bigint, route_name text, ended_ms bigint, minutes integer, power_w integer, ftp_w integer)
language sql stable security invoker set search_path = '' as $$
  with efforts as (
    select s.activity_id, a.route_name, s.timestamp_ms,
      sum(least(s.power_w, 2000)) over w20 / greatest(1200.0, count(*) over w20) as w20, count(*) over w20 as n20,
      sum(least(s.power_w, 2000)) over w60 / greatest(3600.0, count(*) over w60) as w60, count(*) over w60 as n60
    from public.activities a
    join public.activity_samples s on s.activity_id = a.id
    where a.user_id = (select auth.uid())
      -- ended_at is rewritten on every save, so this skips old rides cheaply.
      and a.ended_at >= to_timestamp(since_ms / 1000.0)
      and s.timestamp_ms > since_ms
    window w20 as (partition by s.activity_id order by s.timestamp_ms range between 1199999 preceding and current row),
           w60 as (partition by s.activity_id order by s.timestamp_ms range between 3599999 preceding and current row)
  ), best as (
    select *, case when n60 >= 3420 and (n20 < 1140 or w60 > w20 * 0.95) then 60 else 20 end as minutes
    from efforts
    where n20 >= 1140 or n60 >= 3420
  )
  select activity_id, route_name, timestamp_ms, minutes,
    round(case minutes when 60 then w60 else w20 end)::integer,
    round(case minutes when 60 then w60 else w20 * 0.95 end)::integer
  from best
  order by case minutes when 60 then w60 else w20 * 0.95 end desc, timestamp_ms desc, activity_id desc
  limit 1
$$;

revoke execute on function public.best_ride_effort(bigint) from public, anon;
grant execute on function public.best_ride_effort(bigint) to authenticated;
