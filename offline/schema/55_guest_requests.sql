-- ============================================================
-- Guest waiter call and discount code check
-- (same as supabase/migrations/20261204_04 + 20261204_05).
-- ============================================================
-- Waiter call from the guest menu: the table's own label, one open call per table.
CREATE OR REPLACE FUNCTION public.guest_call_waiter(p_table_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  t record;
begin
  select tb.id, tb.restaurant_id, tb.table_number, tb.seq, tb.name,
         r.status, coalesce(r.settings, '{}'::jsonb) as settings
    into t
    from public.tables tb
    join public.restaurants r on r.id = tb.restaurant_id
   where tb.id = p_table_id;
  if not found then
    raise exception 'waiter call: table not found' using errcode = '22023';
  end if;
  if t.status not in ('active', 'trial') then
    raise exception 'waiter call: restaurant not available' using errcode = '22023';
  end if;
  if t.settings->>'show_call_waiter' = 'false' then
    raise exception 'waiter call: switched off' using errcode = '22023';
  end if;

  -- An open call counts for 10 minutes; after that the guest may call again.
  if exists (select 1 from public.waiter_calls w
              where w.table_id = t.id and w.status = 'pending'
                and w.created_at > now() - interval '10 minutes') then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  if (select count(*) from public.waiter_calls w
       where w.restaurant_id = t.restaurant_id and w.created_at > now() - interval '1 minute') >= 30 then
    raise exception 'waiter call: too many calls' using errcode = '22023';
  end if;

  insert into public.waiter_calls (restaurant_id, table_id, table_number, table_name, status)
  values (t.restaurant_id, t.id, coalesce(nullif(btrim(t.table_number::text), ''), t.seq::text), t.name, 'pending');
  return jsonb_build_object('ok', true, 'already', false);
end $function$;

revoke all on function public.guest_call_waiter(uuid) from public;
grant execute on function public.guest_call_waiter(uuid) to anon, authenticated;

-- Discount code check for the delivery checkout (called by the server only).
CREATE OR REPLACE FUNCTION public.guest_check_discount_code(p_restaurant_id uuid, p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  d public.discount_codes;
begin
  select * into d
    from public.discount_codes
   where restaurant_id = p_restaurant_id
     and active
     and lower(code) = lower(btrim(coalesce(p_code, '')))
   limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  if d.expires_at is not null and d.expires_at < now() then
    return jsonb_build_object('ok', false, 'reason', 'expired');
  end if;
  if d.max_uses is not null and coalesce(d.used_count, 0) >= d.max_uses then
    return jsonb_build_object('ok', false, 'reason', 'used_up');
  end if;
  return jsonb_build_object(
    'ok', true,
    'id', d.id,
    'code', d.code,
    'discount_type', d.discount_type,
    'discount_value', d.discount_value,
    'min_order_amount', coalesce(d.min_order_amount, 0)
  );
end $function$;

revoke all on function public.guest_check_discount_code(uuid, text) from public, anon, authenticated;
grant execute on function public.guest_check_discount_code(uuid, text) to service_role;

drop policy if exists public_insert_waiter_calls on public.waiter_calls;
drop policy if exists public_insert_customer_feedback on public.customer_feedback;
revoke execute on function public.guest_validate_discount_code(uuid, text) from public, anon, authenticated;
