-- ============================================================
-- Signed-in sessions of the restaurant's devices
-- (same as supabase/migrations/20261205_13_sessions.sql).
--
-- Offline differences:
--  - auth.sessions is added here, shaped like Supabase's. offline/runtime/auth.cjs
--    creates a row at sign-in, refuses a refresh once the row is gone or past
--    not_after, and deletes it at sign-out.
--  - Ending a session also revokes its refresh tokens.
--  - No trigger on restaurants.status: offline, the licence decides.
-- ============================================================
create table if not exists auth.sessions (
  id         uuid primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  not_after  timestamptz
);
create index if not exists sessions_user_id_idx on auth.sessions (user_id);
revoke all on auth.sessions from public, anon, authenticated;

-- Sessions signed in before this file keep working until they end.
insert into auth.sessions (id, user_id, created_at)
select session_id, (array_agg(user_id))[1], min(created_at)
  from auth.refresh_tokens
 where revoked_at is null
 group by session_id
on conflict (id) do nothing;

--
-- Every sign-in (owner PIN, staff PIN, customer display) creates one row,
-- keyed by the Supabase auth session id. Signing a person or device out marks
-- the row revoked and deletes the auth session, so its refresh token stops
-- working. Server-only: no access for anon / authenticated.

create table if not exists public.pos_sessions (
  id            uuid primary key,
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  kind          text not null check (kind in ('owner', 'staff', 'display')),
  staff_id      uuid references public.staff(id) on delete cascade,
  role_id       uuid,
  device_id     text,
  user_agent    text,
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  expires_at    timestamptz not null,
  revoked_at    timestamptz,
  constraint pos_sessions_staff_ok check ((kind = 'staff') = (staff_id is not null))
);

create index if not exists pos_sessions_restaurant_live on public.pos_sessions (restaurant_id) where revoked_at is null;
create index if not exists pos_sessions_staff_live on public.pos_sessions (staff_id) where revoked_at is null;
create index if not exists pos_sessions_expires_live on public.pos_sessions (expires_at) where revoked_at is null;
create index if not exists pos_sessions_revoked on public.pos_sessions (revoked_at) where revoked_at is not null;

alter table public.pos_sessions enable row level security;
revoke all on public.pos_sessions from public, anon, authenticated;
grant select, insert, update, delete on public.pos_sessions to service_role;

-- ── Internal: end these sessions ─────────────────────────────────
create or replace function public.pos_end_sessions(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n integer;
begin
  if p_ids is null or cardinality(p_ids) = 0 then
    return 0;
  end if;
  update public.pos_sessions set revoked_at = now()
   where id = any (p_ids) and revoked_at is null;
  get diagnostics v_n = row_count;
  update auth.refresh_tokens set revoked_at = now()
   where session_id = any (p_ids) and revoked_at is null;
  delete from auth.sessions where id = any (p_ids);
  return v_n;
end $$;
revoke all on function public.pos_end_sessions(uuid[]) from public, anon, authenticated, service_role;

-- ── Sign out sessions of a restaurant ────────────────────────────
-- p_staff_id / p_kind / p_session_id narrow the set. p_everything also ends
-- every other auth session of the restaurant's sign-in user (sessions made
-- before this table existed). p_keep is never ended.
create or replace function public.pos_revoke_sessions(
  p_restaurant_id uuid,
  p_staff_id      uuid    default null,
  p_kind          text    default null,
  p_session_id    uuid    default null,
  p_everything    boolean default false,
  p_keep          uuid    default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ids   uuid[];
  v_n     integer;
  v_owner uuid;
  v_extra integer := 0;
begin
  if p_restaurant_id is null then
    raise exception 'restaurant required' using errcode = '22023';
  end if;

  select coalesce(array_agg(id), '{}') into v_ids
    from public.pos_sessions
   where restaurant_id = p_restaurant_id
     and revoked_at is null
     and (p_staff_id   is null or staff_id = p_staff_id)
     and (p_kind       is null or kind = p_kind)
     and (p_session_id is null or id = p_session_id)
     and (p_keep       is null or id <> p_keep);

  v_n := public.pos_end_sessions(v_ids);

  if p_everything then
    select owner_id into v_owner from public.restaurants where id = p_restaurant_id;
    if v_owner is not null then
      delete from auth.sessions
       where user_id = v_owner
         and (p_keep is null or id <> p_keep);
      get diagnostics v_extra = row_count;
      update auth.refresh_tokens set revoked_at = now()
       where user_id = v_owner and revoked_at is null
         and (p_keep is null or session_id <> p_keep);
    end if;
  end if;

  return greatest(v_n, v_extra);
end $$;
revoke all on function public.pos_revoke_sessions(uuid, uuid, text, uuid, boolean, uuid) from public, anon, authenticated;
grant execute on function public.pos_revoke_sessions(uuid, uuid, text, uuid, boolean, uuid) to service_role;

-- ── Tidy up: end expired sessions, drop old rows ─────────────────
create or replace function public.pos_purge_sessions()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ids uuid[];
  v_n   integer;
begin
  select coalesce(array_agg(id), '{}') into v_ids
    from (select id from public.pos_sessions
           where revoked_at is null and expires_at < now()
           limit 500) s;
  v_n := public.pos_end_sessions(v_ids);
  delete from public.pos_sessions
   where coalesce(revoked_at, expires_at) < now() - interval '30 days';
  return v_n;
end $$;
revoke all on function public.pos_purge_sessions() from public, anon, authenticated;
grant execute on function public.pos_purge_sessions() to service_role;

-- ── Record a new sign-in ─────────────────────────────────────────
-- p_id must be a live auth session of this restaurant's sign-in user. The
-- auth session gets the same end time, so it can't be refreshed after it.
-- p_previous (the browser's earlier session, if any) is ended.
create or replace function public.pos_register_session(
  p_id            uuid,
  p_restaurant_id uuid,
  p_kind          text,
  p_staff_id      uuid,
  p_device_id     text,
  p_user_agent    text,
  p_ttl_seconds   integer,
  p_previous      uuid default null
)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner   uuid;
  v_role_id uuid;
  v_expires timestamptz;
begin
  if p_kind not in ('owner', 'staff', 'display') then
    raise exception 'bad kind' using errcode = '22023';
  end if;
  if p_ttl_seconds is null or p_ttl_seconds < 60 or p_ttl_seconds > 400 * 86400 then
    raise exception 'bad ttl' using errcode = '22023';
  end if;

  select owner_id into v_owner from public.restaurants where id = p_restaurant_id;
  if v_owner is null then
    raise exception 'restaurant not found' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.sessions where id = p_id and user_id = v_owner) then
    raise exception 'session not found' using errcode = '22023';
  end if;

  if p_kind = 'staff' then
    select role_id into v_role_id
      from public.staff
     where id = p_staff_id and restaurant_id = p_restaurant_id and status = 'active';
    if not found then
      raise exception 'staff not found' using errcode = '22023';
    end if;
  elsif p_staff_id is not null then
    raise exception 'staff not expected' using errcode = '22023';
  end if;

  v_expires := now() + make_interval(secs => p_ttl_seconds);

  insert into public.pos_sessions (id, restaurant_id, kind, staff_id, role_id, device_id, user_agent, expires_at)
  values (p_id, p_restaurant_id, p_kind, p_staff_id, v_role_id,
          left(p_device_id, 64), left(p_user_agent, 300), v_expires);

  update auth.sessions set not_after = v_expires where id = p_id;

  if p_previous is not null and p_previous <> p_id
     and (exists (select 1 from auth.sessions where id = p_previous and user_id = v_owner)
          or exists (select 1 from public.pos_sessions where id = p_previous and restaurant_id = p_restaurant_id)) then
    perform public.pos_end_sessions(array[p_previous]);
  end if;

  perform public.pos_purge_sessions();
  return v_expires;
end $$;
revoke all on function public.pos_register_session(uuid, uuid, text, uuid, text, text, integer, uuid) from public, anon, authenticated;
grant execute on function public.pos_register_session(uuid, uuid, text, uuid, text, text, integer, uuid) to service_role;

-- ── Is this session still signed in? ─────────────────────────────
-- Also notes when it was last used (at most every 5 minutes).
create or replace function public.pos_session_alive(p_id uuid, p_restaurant_id uuid, p_staff_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_seen timestamptz;
begin
  select last_seen_at into v_seen
    from public.pos_sessions
   where id = p_id
     and restaurant_id = p_restaurant_id
     and revoked_at is null
     and expires_at > now()
     and kind <> 'display'
     and staff_id is not distinct from p_staff_id;
  if not found then
    return false;
  end if;
  if v_seen < now() - interval '5 minutes' then
    update public.pos_sessions set last_seen_at = now() where id = p_id;
  end if;
  return true;
end $$;
revoke all on function public.pos_session_alive(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.pos_session_alive(uuid, uuid, uuid) to service_role;

-- ── Sign people out when their access changes ────────────────────
create or replace function public.pos_sessions_on_staff_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    perform public.pos_revoke_sessions(old.restaurant_id, p_staff_id => old.id);
    return old;
  end if;
  if new.status is distinct from old.status and new.status <> 'active'
     or new.role_id is distinct from old.role_id
     or new.role is distinct from old.role then
    perform public.pos_revoke_sessions(old.restaurant_id, p_staff_id => old.id);
  end if;
  return new;
end $$;
revoke all on function public.pos_sessions_on_staff_change() from public, anon, authenticated, service_role;

drop trigger if exists pos_sessions_staff_update on public.staff;
create trigger pos_sessions_staff_update
  after update of status, role_id, role on public.staff
  for each row execute function public.pos_sessions_on_staff_change();

drop trigger if exists pos_sessions_staff_delete on public.staff;
create trigger pos_sessions_staff_delete
  before delete on public.staff
  for each row execute function public.pos_sessions_on_staff_change();

create or replace function public.pos_sessions_on_pin_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.pin_hash is distinct from old.pin_hash then
    perform public.pos_revoke_sessions(new.restaurant_id, p_staff_id => new.staff_id);
  end if;
  return new;
end $$;
revoke all on function public.pos_sessions_on_pin_change() from public, anon, authenticated, service_role;

drop trigger if exists pos_sessions_pin_change on public.staff_secrets;
create trigger pos_sessions_pin_change
  after update of pin_hash on public.staff_secrets
  for each row execute function public.pos_sessions_on_pin_change();

create or replace function public.pos_sessions_on_secret_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.password_hash is distinct from old.password_hash
     or new.auth_secret is distinct from old.auth_secret then
    perform public.pos_revoke_sessions(new.restaurant_id, p_everything => true);
  elsif new.owner_pin_hash is distinct from old.owner_pin_hash then
    perform public.pos_revoke_sessions(new.restaurant_id, p_kind => 'owner');
  end if;
  return new;
end $$;
revoke all on function public.pos_sessions_on_secret_change() from public, anon, authenticated, service_role;

drop trigger if exists pos_sessions_secret_change on public.restaurant_secrets;
create trigger pos_sessions_secret_change
  after update of password_hash, auth_secret, owner_pin_hash on public.restaurant_secrets
  for each row execute function public.pos_sessions_on_secret_change();
