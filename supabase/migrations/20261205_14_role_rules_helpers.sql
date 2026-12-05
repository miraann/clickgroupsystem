-- Helpers for role-aware rules: who is signed in on this request.
--
-- Every helper reads the live pos_sessions row named by the token's
-- session_id claim (see 20261205_13). A session that was signed out, has
-- expired, belongs to an inactive staff member or a suspended restaurant has
-- no rights at all. Policies call them as (select public.fn(...)) so they run
-- once per statement.

create or replace function public.pos_current()
returns table (restaurant_id uuid, kind text, staff_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select p.restaurant_id, p.kind, p.staff_id
    from public.pos_sessions p
    join public.restaurants r on r.id = p.restaurant_id
   where p.id = (nullif(auth.jwt() ->> 'session_id', ''))::uuid
     and p.revoked_at is null
     and p.expires_at > now()
     and r.owner_id = auth.uid()
     and r.status in ('active', 'trial')
     and (p.kind <> 'staff'
          or exists (select 1 from public.staff s
                      where s.id = p.staff_id and s.restaurant_id = p.restaurant_id and s.status = 'active'))
$$;
revoke all on function public.pos_current() from public, anon, authenticated;

-- Restaurant of any signed-in device (owner, staff, customer display).
create or replace function public.pos_rid()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select restaurant_id from public.pos_current()
$$;

-- Restaurant of an owner or staff sign-in (not a customer display).
create or replace function public.pos_staff_rid()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select restaurant_id from public.pos_current() where kind in ('owner', 'staff')
$$;

create or replace function public.pos_is_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select kind = 'owner' from public.pos_current()), false)
$$;

-- Owner: always. Staff: their role grants one of the keys, or a key below one
-- of them (same rule as hasPermission() in the app). Display: never.
create or replace function public.has_any_perm(p_keys text[])
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select case c.kind
             when 'owner' then true
             when 'staff' then exists (
               select 1
                 from public.staff s
                 join public.restaurant_roles rr on rr.id = s.role_id and rr.restaurant_id = s.restaurant_id
                 cross join lateral jsonb_each(case when jsonb_typeof(rr.permissions) = 'object' then rr.permissions else '{}'::jsonb end) e
                where s.id = c.staff_id
                  and e.value = 'true'::jsonb
                  and exists (select 1 from unnest(p_keys) k where e.key = k or starts_with(e.key, k || '.')))
             else false
           end
      from public.pos_current() c), false)
$$;

create or replace function public.has_perm(p_key text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.has_any_perm(array[p_key])
$$;

-- Plan module switched on for the signed-in restaurant (missing key = on).
create or replace function public.has_module(p_key text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select case
             when jsonb_typeof(r.settings -> 'modules') = 'object' and (r.settings -> 'modules') ? p_key
               then (r.settings -> 'modules' -> p_key) = 'true'::jsonb
             else true
           end
      from public.restaurants r
     where r.id = (select restaurant_id from public.pos_current())), false)
$$;

revoke all on function public.pos_rid() from public, anon;
revoke all on function public.pos_staff_rid() from public, anon;
revoke all on function public.pos_is_owner() from public, anon;
revoke all on function public.has_any_perm(text[]) from public, anon;
revoke all on function public.has_perm(text) from public, anon;
revoke all on function public.has_module(text) from public, anon;
grant execute on function public.pos_rid() to authenticated, service_role;
grant execute on function public.pos_staff_rid() to authenticated, service_role;
grant execute on function public.pos_is_owner() to authenticated, service_role;
grant execute on function public.has_any_perm(text[]) to authenticated, service_role;
grant execute on function public.has_perm(text) to authenticated, service_role;
grant execute on function public.has_module(text) to authenticated, service_role;

-- Indexes for the restaurant filter on tables that had none.
create index if not exists idx_customers_restaurant on public.customers (restaurant_id);
create index if not exists idx_delivery_orders_restaurant on public.delivery_orders (restaurant_id);
create index if not exists idx_events_offers_restaurant on public.events_offers (restaurant_id);
create index if not exists idx_members_restaurant on public.members (restaurant_id);
create index if not exists idx_pay_later_restaurant on public.pay_later (restaurant_id);
create index if not exists idx_reservations_restaurant on public.reservations (restaurant_id);
create index if not exists idx_role_messages_restaurant on public.role_messages (restaurant_id);
create index if not exists idx_table_recoveries_restaurant on public.table_recoveries (restaurant_id);

-- Customer display sync channel (private broadcast): any signed-in device of
-- the restaurant may listen; only owner / staff sign-ins may send.
drop policy if exists cfd_sync_receive on realtime.messages;
create policy cfd_sync_receive on realtime.messages
  for select to authenticated
  using (realtime.messages.extension = 'broadcast'
         and realtime.topic() = 'cfd-sync-' || (select public.pos_rid())::text);

drop policy if exists cfd_sync_send on realtime.messages;
create policy cfd_sync_send on realtime.messages
  for insert to authenticated
  with check (realtime.messages.extension = 'broadcast'
              and realtime.topic() = 'cfd-sync-' || (select public.pos_staff_rid())::text);
