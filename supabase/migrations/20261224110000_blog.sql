-- Public blog fed by the iFlySEO webhook. Anyone can read it; only the server writes.
create table public.blog_posts (
  id bigint generated always as identity primary key,
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title text not null check (title <> ''),
  description text not null default '',
  content text not null,
  image_url text not null default '',
  image_alt text not null default '',
  published_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- iFlySEO identifiers: the version now shown and every delivery already applied.
  source_post_id text not null unique,
  delivery_ids text[] not null
);
create index blog_posts_published_idx on public.blog_posts (published_at desc, id desc);

alter table public.blog_posts enable row level security;
revoke all on public.blog_posts from public, anon, authenticated;
grant select (id, slug, title, description, content, image_url, image_alt, published_at, updated_at)
  on public.blog_posts to anon, authenticated;
create policy "Anyone can read the blog" on public.blog_posts for select to anon, authenticated using (true);

-- The server proves itself with the token already provisioned for the shared import key.
-- A repeated delivery changes nothing, and a new version keeps the address of the article.
-- Keep in step with publish_blog_post in app/db.py.
create function public.publish_blog_post(server_token text, article jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  target public.blog_posts;
  free_slug text := article->>'slug';
  suffix integer := 1;
begin
  if not exists (
    select 1 from climber_private.import_owner where token_hash = sha256(convert_to(server_token, 'UTF8'))
  ) then
    raise insufficient_privilege using message = 'Only the server can publish articles';
  end if;
  perform pg_advisory_xact_lock(hashtext('public.blog_posts'));

  select * into target from public.blog_posts where article->>'delivery_id' = any(delivery_ids);
  if found then
    return jsonb_build_object('id', target.id, 'slug', target.slug);
  end if;

  select * into target from public.blog_posts b
  where b.source_post_id in (article->>'post_id', article->>'replaces_post_id')
    or b.id::text = article->>'replaces_remote_id'
  order by (b.source_post_id = article->>'post_id') desc, b.id limit 1;
  if found then
    update public.blog_posts set
      title = article->>'title', description = article->>'description', content = article->>'content',
      image_url = article->>'image_url', image_alt = article->>'image_alt', updated_at = now(),
      source_post_id = article->>'post_id', delivery_ids = delivery_ids || (article->>'delivery_id')
    where id = target.id;
    return jsonb_build_object('id', target.id, 'slug', target.slug);
  end if;

  while exists (select 1 from public.blog_posts where slug = free_slug) loop
    suffix := suffix + 1;
    free_slug := (article->>'slug') || '-' || suffix;
  end loop;
  insert into public.blog_posts
    (slug, title, description, content, image_url, image_alt, published_at, source_post_id, delivery_ids)
  values (free_slug, article->>'title', article->>'description', article->>'content', article->>'image_url',
    article->>'image_alt', (article->>'published_at')::timestamptz, article->>'post_id',
    array[article->>'delivery_id'])
  returning * into target;
  return jsonb_build_object('id', target.id, 'slug', target.slug);
end $$;
revoke all on function public.publish_blog_post(text, jsonb) from public;
grant execute on function public.publish_blog_post(text, jsonb) to anon, authenticated;
