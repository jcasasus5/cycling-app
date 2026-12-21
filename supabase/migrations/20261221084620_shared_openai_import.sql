-- Only the deployment operator can designate the verified account and provision
-- the server token digest. The OpenAI key stays encrypted in the owner's row.
create schema if not exists climber_private;
revoke all on schema climber_private from public, anon, authenticated;
create table climber_private.import_owner (
  singleton boolean primary key default true check (singleton),
  user_id uuid not null references auth.users(id) on delete cascade,
  token_hash bytea not null check (octet_length(token_hash) = 32)
);
revoke all on climber_private.import_owner from public, anon, authenticated;
alter table climber_private.import_owner enable row level security;

create function public.can_manage_import_key() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from climber_private.import_owner where user_id = auth.uid())
$$;
revoke all on function public.can_manage_import_key() from public, anon;
grant execute on function public.can_manage_import_key() to authenticated;

create function public.import_key_ciphertext(server_token text) returns text
language sql stable security definer set search_path = '' as $$
  select s.openai_api_key_encrypted
  from climber_private.import_owner o join public.user_settings s on s.user_id = o.user_id
  where auth.uid() is not null and o.token_hash = sha256(convert_to(server_token, 'UTF8'))
$$;
revoke all on function public.import_key_ciphertext(text) from public, anon;
grant execute on function public.import_key_ciphertext(text) to authenticated;

-- Reject direct writes through PostgREST too, without blocking ordinary settings.
create function climber_private.guard_import_key() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if (case when tg_op = 'INSERT' then new.openai_api_key_encrypted is not null
           else new.openai_api_key_encrypted is distinct from old.openai_api_key_encrypted end)
     and not public.can_manage_import_key() then
    raise insufficient_privilege using message = 'Only the import administrator can change the key';
  end if;
  return new;
end $$;
create trigger guard_import_key before insert or update on public.user_settings
for each row execute function climber_private.guard_import_key();
