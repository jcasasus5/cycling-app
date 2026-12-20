-- Personal routes and their segments are only accessible through owner policies.
drop policy routes_public_read on public.routes;
drop policy route_segments_public_read on public.route_segments;
drop index public.routes_public_created_idx;

-- Preserve the recorded name, measurements and samples as for a deleted route.
update public.activities a set route_id = null
from public.routes r where r.id = a.route_id and a.user_id <> r.user_id;

alter policy activities_owner_all on public.activities
  with check (
    (select auth.uid()) = user_id and (
      route_id is null or exists (
        select 1 from public.routes
        where routes.id = activities.route_id and routes.user_id = (select auth.uid())
      )
    )
  );

update public.routes set is_public = false where is_public;
alter table public.routes add constraint routes_private_only check (not is_public);
