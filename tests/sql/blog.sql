-- Run only against a disposable database with the repository migrations applied.
begin;
create function pg_temp.check_that(ok boolean, description text) returns void
language plpgsql as $$ begin
  if ok is distinct from true then raise exception 'FAILED: %', description; end if;
  raise notice 'PASS: %', description;
end $$;
create function pg_temp.article(changes jsonb) returns jsonb language sql as $$
  select '{"delivery_id":"d1","post_id":"p1","replaces_post_id":null,"replaces_remote_id":null,"slug":"angliru",
    "title":"Angliru","description":"","content":"<p>Uno</p>","image_url":"","image_alt":"",
    "published_at":"2026-12-24T10:00:00+00:00"}'::jsonb || changes
$$;
create temp table published (key text primary key, value jsonb);
grant all on published to anon;
insert into auth.users (id) values ('a0000000-0000-0000-0000-000000000001');
insert into climber_private.import_owner (user_id, token_hash)
values ('a0000000-0000-0000-0000-000000000001', sha256(convert_to('test-only', 'UTF8')));
set local role anon;
do $$ begin
  begin
    perform public.publish_blog_post('wrong', pg_temp.article('{}'));
    raise exception 'FAILED: published without the server token';
  exception when insufficient_privilege then null; end;
  begin
    perform public.publish_blog_post(null, pg_temp.article('{}'));
    raise exception 'FAILED: published with a null token';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.blog_posts (slug, title, content, source_post_id, delivery_ids) values ('x', 'x', 'x', 'x', '{}');
    raise exception 'FAILED: direct insert accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform delivery_ids from public.blog_posts;
    raise exception 'FAILED: delivery identifiers are readable';
  exception when insufficient_privilege then null; end;
end $$;
insert into published values ('first', public.publish_blog_post('test-only', pg_temp.article('{}')));
select pg_temp.check_that(
  public.publish_blog_post('test-only', pg_temp.article('{"title":"Repetido"}')) = (select value from published)
  and (select count(*) = 1 and min(title) = 'Angliru' from (select title from public.blog_posts) b),
  'a repeated delivery changes nothing');
select pg_temp.check_that(
  public.publish_blog_post('test-only', pg_temp.article(jsonb_build_object('delivery_id', 'd2', 'post_id', 'p2',
    'slug', 'otra', 'title', 'Angliru 2', 'replaces_remote_id', (select value->>'id' from published))))
  = (select value from published), 'a new version keeps identifier and address');
select pg_temp.check_that((select title = 'Angliru 2' and published_at = '2026-12-24 10:00+00' from public.blog_posts),
  'a new version replaces the text and keeps the date');
select pg_temp.check_that(public.publish_blog_post('test-only', pg_temp.article('{}')) = (select value from published)
  and (select title = 'Angliru 2' from public.blog_posts), 'an old delivery does not bring the old text back');
select pg_temp.check_that(
  public.publish_blog_post('test-only', pg_temp.article('{"delivery_id":"d3","post_id":"p3"}'))->>'slug' = 'angliru-2',
  'another article with the same slug gets its own address');
rollback;
