-- ============================================================
-- Table QR codes, guest table lookup and guest order by code
-- (same as supabase/migrations/20261205_01 + 20261205_02).
-- ============================================================
-- Per-table code used in the table's QR link.
alter table public.tables add column if not exists qr_token text;
update public.tables set qr_token = replace(gen_random_uuid()::text, '-', '') where qr_token is null;
alter table public.tables
  alter column qr_token set default replace(gen_random_uuid()::text, '-', ''),
  alter column qr_token set not null;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'tables_qr_token_len') then
    alter table public.tables add constraint tables_qr_token_len check (length(qr_token) >= 24);
  end if;
end $$;
create unique index if not exists tables_qr_token_key on public.tables (qr_token);

-- New code for one table (the old QR stops working). Runs as the caller, so
-- the normal table policies decide who may do it.
CREATE OR REPLACE FUNCTION public.rotate_table_qr_token(p_table_id uuid)
 RETURNS text
 LANGUAGE sql
 SET search_path TO 'public'
AS $function$
  update public.tables
     set qr_token = replace(gen_random_uuid()::text, '-', ''), updated_at = now()
   where id = p_table_id
  returning qr_token
$function$;
revoke all on function public.rotate_table_qr_token(uuid) from public, anon;
grant execute on function public.rotate_table_qr_token(uuid) to authenticated, service_role;

-- Guest menu: the table behind a QR code.
CREATE OR REPLACE FUNCTION public.guest_table(p_token text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
           'restaurant_id', t.restaurant_id,
           'seq',           t.seq,
           'table_number',  t.table_number,
           'name',          t.name)
    from public.tables t
    join public.restaurants r on r.id = t.restaurant_id
   where t.qr_token = p_token
     and coalesce(t.active, true)
     and r.status in ('active', 'trial')
$function$;
revoke all on function public.guest_table(text) from public;
grant execute on function public.guest_table(text) to anon, authenticated, service_role;

-- Guest order from the QR menu.
CREATE OR REPLACE FUNCTION public.guest_send_to_kitchen(p_token text, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  t record;
begin
  select tb.restaurant_id, tb.seq, tb.table_number, r.status,
         coalesce(r.settings, '{}'::jsonb) as settings
    into t
    from public.tables tb
    join public.restaurants r on r.id = tb.restaurant_id
   where tb.qr_token = p_token
     and coalesce(tb.active, true);
  if not found then
    raise exception 'guest order: table not found' using errcode = '22023';
  end if;
  if t.status not in ('active', 'trial') then
    raise exception 'guest order: restaurant not available' using errcode = '22023';
  end if;
  if t.settings->>'enable_qr_ordering' = 'false' then
    raise exception 'guest order: switched off' using errcode = '22023';
  end if;
  if (select count(*) from public.audit_logs a
       where a.restaurant_id = t.restaurant_id and a.action = 'guest_order'
         and a.created_at > now() - interval '1 minute'
         and a.metadata->>'table' = coalesce(nullif(btrim(t.table_number), ''), t.seq::text)) >= 5
  or (select count(*) from public.audit_logs a
       where a.restaurant_id = t.restaurant_id and a.action = 'guest_order'
         and a.created_at > now() - interval '1 minute') >= 60 then
    raise exception 'guest order: too many orders' using errcode = '22023';
  end if;

  return public.pos_send_to_kitchen(t.restaurant_id, t.seq, 0, p_items, 'guest', 'pending');
end $function$;
revoke all on function public.guest_send_to_kitchen(text, jsonb) from public;
grant execute on function public.guest_send_to_kitchen(text, jsonb) to anon, authenticated, service_role;

-- Waiter call by QR code.
CREATE OR REPLACE FUNCTION public.guest_call_waiter(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_id uuid;
begin
  select tb.id into v_id from public.tables tb where tb.qr_token = p_token;
  if not found then
    raise exception 'waiter call: table not found' using errcode = '22023';
  end if;
  return public.guest_call_waiter(v_id);
end $function$;
revoke all on function public.guest_call_waiter(text) from public;
grant execute on function public.guest_call_waiter(text) to anon, authenticated, service_role;

-- Guest order tracking: items from the last 24 hours.
CREATE OR REPLACE FUNCTION public.guest_order_items(p_order_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', i.id, 'item_name', i.item_name, 'qty', i.qty, 'status', i.status
         ) order by i.created_at), '[]'::jsonb)
  from public.order_items i
  where i.order_id = p_order_id
    and i.created_at > now() - interval '24 hours'
$function$;

-- Public restaurant info: only restaurants that are open for business.
CREATE OR REPLACE VIEW public.restaurant_public AS
 SELECT id,
    name,
    logo_url,
    menu_slug,
    (settings ->> 'currency'::text) AS currency,
    (settings ->> 'default_language'::text) AS default_language,
    COALESCE(( SELECT jsonb_object_agg(e.key, e.value) AS jsonb_object_agg
           FROM jsonb_each(COALESCE(r.settings, '{}'::jsonb)) e(key, value)
          WHERE (e.key = ANY (ARRAY['facebook'::text, 'instagram'::text, 'snapchat'::text, 'whatsapp'::text, 'tiktok'::text, 'twitter'::text, 'youtube'::text, 'maps_url'::text, 'website'::text, 'delivery_enabled'::text, 'default_delivery_fee'::text, 'min_order_amount'::text, 'estimated_delivery_time'::text, 'free_delivery_above'::text, 'delivery_note'::text, 'show_delivery_button'::text, 'dine_in_note'::text, 'show_call_waiter'::text, 'enable_qr_ordering'::text]))), '{}'::jsonb) AS settings
   FROM restaurants r
  WHERE r.status = ANY (ARRAY['active'::text, 'trial'::text]);

drop policy if exists public_read_tables on public.tables;
drop policy if exists public_read_table_groups on public.table_groups;
revoke execute on function public.pos_send_to_kitchen(uuid, integer, integer, jsonb, text, text) from public, anon;
revoke execute on function public.guest_call_waiter(uuid) from public, anon, authenticated;
