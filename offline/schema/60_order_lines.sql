-- ============================================================
-- Order lines: price checks, server pricing, line changes on the server
-- (same as supabase/migrations/20261205_09 + 20261205_10).
-- ============================================================
-- Item lines always have a real price and quantity.
alter table public.order_items drop constraint if exists order_items_price_ok;
alter table public.order_items add constraint order_items_price_ok check (item_price >= 0) not valid;
alter table public.order_items validate constraint order_items_price_ok;
alter table public.order_items drop constraint if exists order_items_qty_ok;
alter table public.order_items add constraint order_items_qty_ok check (qty > 0 and qty <= 999) not valid;
alter table public.order_items validate constraint order_items_qty_ok;

-- Staff order lines priced from the menu (+ chosen options).
CREATE OR REPLACE FUNCTION public.pos_price_staff_items(p_restaurant_id uuid, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare
  e           jsonb;
  m           record;
  v_ids       text[];
  v_opts      uuid[];
  v_opt_n     int;
  v_opt_price numeric;
  v_qty       int;
  v_station   uuid;
  v_out       jsonb := '[]'::jsonb;
  c_uuid      constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'order: no items' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 200 then
    raise exception 'order: too many items' using errcode = '22023';
  end if;

  for e in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(e) <> 'object' or coalesce(e->>'menu_item_id', '') !~ c_uuid then
      raise exception 'order: unknown menu item' using errcode = '22023';
    end if;
    select mi.id, mi.name, coalesce(mi.price, 0) as price
      into m
      from public.menu_items mi
     where mi.id = (e->>'menu_item_id')::uuid
       and mi.restaurant_id = p_restaurant_id;
    if not found then
      raise exception 'order: unknown menu item' using errcode = '22023';
    end if;

    v_qty := case when (e->>'qty') ~ '^[0-9]{1,3}$' then (e->>'qty')::int end;
    if v_qty is null or v_qty < 1 then
      raise exception 'order: bad quantity' using errcode = '22023';
    end if;

    v_ids := array(
      select x from jsonb_array_elements_text(
        case when jsonb_typeof(e->'option_ids') = 'array' then e->'option_ids' else '[]'::jsonb end) x);
    if exists (select 1 from unnest(v_ids) x where x !~ c_uuid) then
      raise exception 'order: option not available for this item' using errcode = '22023';
    end if;
    v_opts := array(select distinct x::uuid from unnest(v_ids) x);

    select count(*), coalesce(sum(coalesce(o.price, 0)), 0)
      into v_opt_n, v_opt_price
      from public.modifier_options o
      join public.menu_modifiers mm on mm.id = o.modifier_id and mm.restaurant_id = p_restaurant_id
     where o.id = any(v_opts)
       and exists (select 1 from public.menu_item_modifiers l
                   where l.item_id = m.id and l.modifier_id = o.modifier_id);
    if v_opt_n <> coalesce(array_length(v_opts, 1), 0) then
      raise exception 'order: option not available for this item' using errcode = '22023';
    end if;

    v_station := null;
    if coalesce(e->>'station_id', '') ~ c_uuid then
      select ks.id into v_station
        from public.kds_stations ks
       where ks.id = (e->>'station_id')::uuid and ks.restaurant_id = p_restaurant_id;
    end if;

    v_out := v_out || jsonb_build_object(
      'menu_item_id', m.id,
      'item_name',    m.name,
      'item_price',   m.price + v_opt_price,
      'qty',          v_qty,
      'note',         nullif(left(btrim(coalesce(e->>'note', '')), 500), ''),
      'station_id',   v_station
    );
  end loop;

  return v_out;
end $function$;
revoke all on function public.pos_price_staff_items(uuid, jsonb) from public, anon, authenticated;

-- Send to kitchen: staff lines that name their options are priced here.
CREATE OR REPLACE FUNCTION public.pos_send_to_kitchen(p_restaurant_id uuid, p_table_number integer, p_guests integer, p_items jsonb, p_source text DEFAULT 'staff'::text, p_item_status text DEFAULT 'sent'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_guest     boolean := auth.uid() is null;
  v_table     record;
  v_rows      jsonb;
  v_order_id  uuid;
  v_order_num text;
  v_is_new    boolean := false;
  v_items     jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'pos_send_to_kitchen: no items supplied';
  end if;
  if p_item_status not in ('sent', 'pending') then
    raise exception 'pos_send_to_kitchen: bad item status %', p_item_status;
  end if;

  if v_guest then
    -- anon = a guest on the QR menu: pending items for staff approval, on a
    -- real table, priced from the menu.
    if coalesce(p_source, '') <> 'guest' or p_item_status <> 'pending' then
      raise exception 'pos_send_to_kitchen: sign in required' using errcode = '42501';
    end if;
    select t.table_number, t.name into v_table
      from public.tables t
     where t.restaurant_id = p_restaurant_id
       and t.seq = p_table_number
       and coalesce(t.active, true)
     limit 1;
    if not found then
      raise exception 'pos_send_to_kitchen: unknown table' using errcode = '22023';
    end if;
    v_rows := public.guest_price_items(p_restaurant_id, p_items, 'guest', ' · ');
  else
    if not (p_restaurant_id in (select public.user_restaurant_ids())) then
      raise exception 'pos_send_to_kitchen: not a member of this restaurant' using errcode = '42501';
    end if;
    if not exists (select 1 from jsonb_array_elements(p_items) x where not (x ? 'option_ids')) then
      v_rows := public.pos_price_staff_items(p_restaurant_id, p_items);
    else
      v_rows := p_items;
    end if;
  end if;

  -- Everyone hitting this table lines up here. Released at commit/rollback.
  perform pg_advisory_xact_lock(hashtext(p_restaurant_id::text), p_table_number);

  select id into v_order_id
  from public.orders
  where restaurant_id = p_restaurant_id
    and table_number  = p_table_number
    and status        = 'active'
  order by created_at desc
  limit 1;

  if v_guest and v_order_id is not null and (
    select count(*) from public.order_items
    where order_id = v_order_id and status = 'pending'
  ) >= 100 then
    raise exception 'pos_send_to_kitchen: too many pending items on this table' using errcode = '22023';
  end if;

  if v_order_id is null then
    insert into public.orders (restaurant_id, table_number, guests, status, source, total)
    values (p_restaurant_id, p_table_number, coalesce(p_guests, 0),
            'active', case when v_guest then 'guest' else 'staff' end, 0)
    returning id into v_order_id;
    v_is_new := true;
  end if;

  -- A fresh number on every send — one physical ticket, one number.
  v_order_num := public.guest_assign_order_number(p_restaurant_id, v_order_id);

  with ins as (
    insert into public.order_items
      (order_id, menu_item_id, item_name, item_price, qty, status, sent_at, note, station_id)
    select
      v_order_id,
      nullif(e->>'menu_item_id', '')::uuid,
      e->>'item_name',
      (e->>'item_price')::numeric,
      coalesce((e->>'qty')::int, 1),
      p_item_status,
      case when p_item_status = 'sent' then now() end,
      nullif(e->>'note', ''),
      nullif(e->>'station_id', '')::uuid
    from jsonb_array_elements(v_rows) as e
    returning id, item_name, item_price, qty, status, note
  )
  select jsonb_agg(to_jsonb(ins)) into v_items from ins;

  if v_guest then
    insert into public.audit_logs (restaurant_id, staff_name, staff_role, action, entity_id, metadata)
    values (
      p_restaurant_id, 'Guest', 'guest', 'guest_order', v_order_id::text,
      jsonb_build_object(
        'table',       coalesce(nullif(v_table.table_number::text, ''), p_table_number::text),
        'table_name',  nullif(v_table.name, ''),
        'items_count', jsonb_array_length(v_rows),
        'items',       (select string_agg((x->>'qty') || '× ' || (x->>'item_name'), ', ')
                        from (select x from jsonb_array_elements(v_rows) x limit 3) first3)
      )
    );
  end if;

  -- total was just refreshed by trg_recalc_order_total — read it back.
  return jsonb_build_object(
    'order_id',  v_order_id,
    'order_num', v_order_num,
    'is_new',    v_is_new,
    'items',     coalesce(v_items, '[]'::jsonb),
    'total',     (select total from public.orders where id = v_order_id)
  );
end $function$;

-- Void one item (server only; the route checks the role).
CREATE OR REPLACE FUNCTION public.pos_void_item(p_restaurant_id uuid, p_item_id uuid, p_reason text, p_by text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r        record;
  v_closed boolean := false;
begin
  if nullif(btrim(coalesce(p_reason, '')), '') is null then
    raise exception 'order: a reason is required' using errcode = '22023';
  end if;
  select i.id, i.order_id, i.item_name, i.item_price, i.qty, i.status, o.status as order_status, o.table_number
    into r
    from public.order_items i
    join public.orders o on o.id = i.order_id
   where i.id = p_item_id and o.restaurant_id = p_restaurant_id
   for update of i, o;
  if not found then
    raise exception 'order: item not found' using errcode = '22023';
  end if;
  if r.order_status <> 'active' then
    raise exception 'order: this order is closed' using errcode = '22023';
  end if;

  if r.status <> 'void' then
    update public.order_items
       set status = 'void', void_reason = left(btrim(p_reason), 300), voided_by = left(p_by, 100)
     where id = p_item_id;
  end if;

  if not exists (select 1 from public.order_items where order_id = r.order_id and status <> 'void') then
    update public.orders set status = 'closed', updated_at = now() where id = r.order_id and status = 'active';
    v_closed := true;
  end if;

  return jsonb_build_object(
    'already', r.status = 'void', 'order_id', r.order_id, 'order_closed', v_closed,
    'item_name', r.item_name, 'price', r.item_price, 'qty', r.qty, 'table', r.table_number::text);
end $function$;

-- Cancel a delivery: void its open items (server only).
CREATE OR REPLACE FUNCTION public.pos_void_delivery_items(p_restaurant_id uuid, p_order_id uuid, p_by text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  n int;
begin
  perform 1 from public.orders
   where id = p_order_id and restaurant_id = p_restaurant_id and source = 'delivery' and status = 'active'
   for update;
  if not found then
    raise exception 'order: delivery order not found or closed' using errcode = '22023';
  end if;
  update public.order_items
     set status = 'void', void_reason = 'Delivery cancelled', voided_by = left(p_by, 100)
   where order_id = p_order_id and status in ('pending', 'sent', 'cooking');
  get diagnostics n = row_count;
  return n;
end $function$;

-- Change one item's price (server only). p_not_above: a discount can't raise it.
CREATE OR REPLACE FUNCTION public.pos_set_item_price(p_restaurant_id uuid, p_item_id uuid, p_price numeric, p_not_above boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r record;
begin
  if p_price is null or p_price < 0 or p_price > 1e12 then
    raise exception 'order: bad price' using errcode = '22023';
  end if;
  select i.id, i.order_id, i.item_name, i.item_price, i.qty, i.status, o.status as order_status, o.table_number
    into r
    from public.order_items i
    join public.orders o on o.id = i.order_id
   where i.id = p_item_id and o.restaurant_id = p_restaurant_id
   for update of i, o;
  if not found then
    raise exception 'order: item not found' using errcode = '22023';
  end if;
  if r.order_status <> 'active' or r.status = 'void' then
    raise exception 'order: this item can no longer be changed' using errcode = '22023';
  end if;
  if p_not_above and p_price > r.item_price then
    raise exception 'order: a discount cannot raise the price' using errcode = '22023';
  end if;

  update public.order_items set item_price = p_price where id = p_item_id;

  return jsonb_build_object(
    'order_id', r.order_id, 'item_name', r.item_name, 'qty', r.qty,
    'old_price', r.item_price, 'new_price', p_price, 'table', r.table_number::text);
end $function$;

-- Move one item to another table (server only).
CREATE OR REPLACE FUNCTION public.pos_transfer_item(p_restaurant_id uuid, p_item_id uuid, p_to_table integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r         record;
  v_status  text;
  v_ostatus text;
  v_target  uuid;
  v_closed  boolean := false;
begin
  if p_to_table is null or p_to_table < 1 or p_to_table > 99999 then
    raise exception 'order: bad table number' using errcode = '22023';
  end if;
  select i.id, i.order_id, i.item_name, i.qty, i.status, o.status as order_status, o.table_number
    into r
    from public.order_items i
    join public.orders o on o.id = i.order_id
   where i.id = p_item_id and o.restaurant_id = p_restaurant_id;
  if not found then
    raise exception 'order: item not found' using errcode = '22023';
  end if;
  if r.table_number = p_to_table then
    raise exception 'order: choose a different table' using errcode = '22023';
  end if;

  -- Same lock as send to kitchen, so the target table can't be opened twice.
  perform pg_advisory_xact_lock(hashtext(p_restaurant_id::text), p_to_table);
  select i.status, o.status into v_status, v_ostatus
    from public.order_items i join public.orders o on o.id = i.order_id
   where i.id = p_item_id
   for update of i, o;
  if v_ostatus <> 'active' or v_status = 'void' then
    raise exception 'order: this item can no longer be moved' using errcode = '22023';
  end if;

  select id into v_target
    from public.orders
   where restaurant_id = p_restaurant_id and table_number = p_to_table and status = 'active'
   order by created_at desc limit 1
   for update;
  if v_target is null then
    insert into public.orders (restaurant_id, table_number, guests, status, source, total)
    values (p_restaurant_id, p_to_table, 0, 'active', 'staff', 0)
    returning id into v_target;
  end if;

  update public.order_items set order_id = v_target where id = p_item_id;

  if not exists (select 1 from public.order_items where order_id = r.order_id and status <> 'void') then
    update public.orders set status = 'closed', updated_at = now() where id = r.order_id and status = 'active';
    v_closed := true;
  end if;

  return jsonb_build_object(
    'item_name', r.item_name, 'qty', r.qty, 'from_table', r.table_number::text,
    'to_table', p_to_table::text, 'order_id', v_target, 'source_closed', v_closed);
end $function$;

-- Pay later: amount worked out here, order closed in the same step (server only).
CREATE OR REPLACE FUNCTION public.pos_pay_later(
  p_restaurant_id  uuid,
  p_order_id       uuid,
  p_discount_id    uuid,
  p_surcharge_id   uuid,
  p_tip            numeric,
  p_customer_name  text,
  p_customer_phone text,
  p_due_date       date,
  p_note           text,
  p_table_num      text,
  p_by             text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  o       record;
  d       record;
  s       record;
  v_sub   numeric;
  v_n     int;
  v_disc  numeric := 0;
  v_sur   numeric := 0;
  v_tip   numeric := greatest(0, coalesce(p_tip, 0));
  v_total numeric;
  v_id    uuid;
begin
  if nullif(btrim(coalesce(p_customer_name, '')), '') is null then
    raise exception 'pay later: customer name required' using errcode = '22023';
  end if;
  select id, status, order_num into o
    from public.orders
   where id = p_order_id and restaurant_id = p_restaurant_id
   for update;
  if not found then
    raise exception 'pay later: order not found' using errcode = '22023';
  end if;
  if o.status <> 'active' then
    raise exception 'pay later: order is not open' using errcode = '22023';
  end if;

  select coalesce(sum(i.item_price * i.qty), 0), count(*)
    into v_sub, v_n
    from public.order_items i
   where i.order_id = p_order_id and i.status <> 'void';
  if v_n = 0 then
    raise exception 'pay later: no items on this order' using errcode = '22023';
  end if;

  if p_discount_id is not null then
    select type, value, min_order into d from public.discounts
     where id = p_discount_id and restaurant_id = p_restaurant_id and active;
    if not found then
      raise exception 'pay later: discount not found or inactive' using errcode = '22023';
    end if;
    if v_sub < coalesce(d.min_order, 0) then
      raise exception 'pay later: order total below discount minimum' using errcode = '22023';
    end if;
    v_disc := case when d.type = 'percentage'
                   then round(v_sub * least(greatest(coalesce(d.value, 0), 0), 100) / 100, 2)
                   else least(greatest(coalesce(d.value, 0), 0), v_sub) end;
  end if;
  if p_surcharge_id is not null then
    select type, value into s from public.surcharges
     where id = p_surcharge_id and restaurant_id = p_restaurant_id and active;
    if not found then
      raise exception 'pay later: surcharge not found or inactive' using errcode = '22023';
    end if;
    v_sur := case when s.type = 'percentage'
                  then round(v_sub * greatest(coalesce(s.value, 0), 0) / 100, 2)
                  else greatest(coalesce(s.value, 0), 0) end;
  end if;
  if v_tip > v_sub then
    raise exception 'pay later: tip larger than the bill' using errcode = '22023';
  end if;
  v_total := greatest(0, v_sub - v_disc + v_sur + v_tip);

  update public.orders set status = 'closed', total = v_total, updated_at = now() where id = p_order_id;

  insert into public.pay_later
    (restaurant_id, customer_name, customer_phone, order_ref, table_num, original_amount,
     paid_amount, due_date, note, status, created_by)
  values
    (p_restaurant_id, left(btrim(p_customer_name), 120), nullif(left(btrim(coalesce(p_customer_phone, '')), 40), ''),
     o.order_num, left(p_table_num, 20), v_total, 0, p_due_date,
     nullif(left(btrim(coalesce(p_note, '')), 500), ''), 'pending', left(p_by, 100))
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'total', v_total, 'order_num', o.order_num);
end $function$;

-- Reopen a paid table from its invoice number (server only; owner).
CREATE OR REPLACE FUNCTION public.pos_recover_table(p_restaurant_id uuid, p_invoice_num text, p_reason text, p_by text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  inv   record;
  o     record;
  v_oid uuid;
begin
  select * into inv
    from public.invoices
   where restaurant_id = p_restaurant_id and invoice_num = btrim(p_invoice_num)
   order by created_at desc limit 1;
  if not found then
    raise exception 'recover: invoice not found' using errcode = '22023';
  end if;

  if inv.order_id is not null then
    select id into v_oid from public.orders where id = inv.order_id and restaurant_id = p_restaurant_id;
  end if;
  if v_oid is null and inv.order_num is not null then
    select id into v_oid
      from public.orders
     where restaurant_id = p_restaurant_id and order_num = inv.order_num and status <> 'active'
     order by updated_at desc limit 1;
  end if;
  if v_oid is null and inv.table_num ~ '^[0-9]{1,6}$' then
    select id into v_oid
      from public.orders
     where restaurant_id = p_restaurant_id and table_number = inv.table_num::int and status <> 'active'
     order by updated_at desc limit 1;
  end if;
  if v_oid is null then
    raise exception 'recover: order not found or already open' using errcode = '22023';
  end if;
  select id, order_num, status, table_number into o from public.orders where id = v_oid for update;
  if o.status = 'active' then
    raise exception 'recover: order not found or already open' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_restaurant_id::text), o.table_number);
  if exists (select 1 from public.orders
              where restaurant_id = p_restaurant_id and table_number = o.table_number
                and status = 'active' and id <> o.id) then
    raise exception 'recover: that table is in use' using errcode = '22023';
  end if;

  update public.orders set status = 'active', updated_at = now() where id = o.id;

  insert into public.table_recoveries (restaurant_id, invoice_num, order_num, table_num, recovered_by, reason)
  values (p_restaurant_id, inv.invoice_num, coalesce(inv.order_num, o.order_num), inv.table_num,
          left(p_by, 100), nullif(left(btrim(coalesce(p_reason, '')), 300), ''));

  return jsonb_build_object('order_id', o.id, 'table_num', inv.table_num,
                            'invoice_num', inv.invoice_num, 'total', inv.total);
end $function$;

revoke all on function public.pos_void_item(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.pos_void_delivery_items(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.pos_set_item_price(uuid, uuid, numeric, boolean) from public, anon, authenticated;
revoke all on function public.pos_transfer_item(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.pos_pay_later(uuid, uuid, uuid, uuid, numeric, text, text, date, text, text, text) from public, anon, authenticated;
revoke all on function public.pos_recover_table(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.pos_void_item(uuid, uuid, text, text) to service_role;
grant execute on function public.pos_void_delivery_items(uuid, uuid, text) to service_role;
grant execute on function public.pos_set_item_price(uuid, uuid, numeric, boolean) to service_role;
grant execute on function public.pos_transfer_item(uuid, uuid, integer) to service_role;
grant execute on function public.pos_pay_later(uuid, uuid, uuid, uuid, numeric, text, text, date, text, text, text) to service_role;
grant execute on function public.pos_recover_table(uuid, text, text, text) to service_role;

-- Send to kitchen: staff lines are priced from the menu.
CREATE OR REPLACE FUNCTION public.pos_send_to_kitchen(p_restaurant_id uuid, p_table_number integer, p_guests integer, p_items jsonb, p_source text DEFAULT 'staff'::text, p_item_status text DEFAULT 'sent'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_guest     boolean := auth.uid() is null;
  v_table     record;
  v_rows      jsonb;
  v_order_id  uuid;
  v_order_num text;
  v_is_new    boolean := false;
  v_items     jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'pos_send_to_kitchen: no items supplied';
  end if;
  if p_item_status not in ('sent', 'pending') then
    raise exception 'pos_send_to_kitchen: bad item status %', p_item_status;
  end if;

  if v_guest then
    -- anon = a guest on the QR menu: pending items for staff approval, on a
    -- real table, priced from the menu.
    if coalesce(p_source, '') <> 'guest' or p_item_status <> 'pending' then
      raise exception 'pos_send_to_kitchen: sign in required' using errcode = '42501';
    end if;
    select t.table_number, t.name into v_table
      from public.tables t
     where t.restaurant_id = p_restaurant_id
       and t.seq = p_table_number
       and coalesce(t.active, true)
     limit 1;
    if not found then
      raise exception 'pos_send_to_kitchen: unknown table' using errcode = '22023';
    end if;
    v_rows := public.guest_price_items(p_restaurant_id, p_items, 'guest', ' · ');
  else
    if not (p_restaurant_id in (select public.user_restaurant_ids())) then
      raise exception 'pos_send_to_kitchen: not a member of this restaurant' using errcode = '42501';
    end if;
    v_rows := public.pos_price_staff_items(p_restaurant_id, p_items);
  end if;

  -- Everyone hitting this table lines up here. Released at commit/rollback.
  perform pg_advisory_xact_lock(hashtext(p_restaurant_id::text), p_table_number);

  select id into v_order_id
  from public.orders
  where restaurant_id = p_restaurant_id
    and table_number  = p_table_number
    and status        = 'active'
  order by created_at desc
  limit 1;

  if v_guest and v_order_id is not null and (
    select count(*) from public.order_items
    where order_id = v_order_id and status = 'pending'
  ) >= 100 then
    raise exception 'pos_send_to_kitchen: too many pending items on this table' using errcode = '22023';
  end if;

  if v_order_id is null then
    insert into public.orders (restaurant_id, table_number, guests, status, source, total)
    values (p_restaurant_id, p_table_number, coalesce(p_guests, 0),
            'active', case when v_guest then 'guest' else 'staff' end, 0)
    returning id into v_order_id;
    v_is_new := true;
  end if;

  -- A fresh number on every send — one physical ticket, one number.
  v_order_num := public.guest_assign_order_number(p_restaurant_id, v_order_id);

  with ins as (
    insert into public.order_items
      (order_id, menu_item_id, item_name, item_price, qty, status, sent_at, note, station_id)
    select
      v_order_id,
      nullif(e->>'menu_item_id', '')::uuid,
      e->>'item_name',
      (e->>'item_price')::numeric,
      coalesce((e->>'qty')::int, 1),
      p_item_status,
      case when p_item_status = 'sent' then now() end,
      nullif(e->>'note', ''),
      nullif(e->>'station_id', '')::uuid
    from jsonb_array_elements(v_rows) as e
    returning id, item_name, item_price, qty, status, note
  )
  select jsonb_agg(to_jsonb(ins)) into v_items from ins;

  if v_guest then
    insert into public.audit_logs (restaurant_id, staff_name, staff_role, action, entity_id, metadata)
    values (
      p_restaurant_id, 'Guest', 'guest', 'guest_order', v_order_id::text,
      jsonb_build_object(
        'table',       coalesce(nullif(v_table.table_number::text, ''), p_table_number::text),
        'table_name',  nullif(v_table.name, ''),
        'items_count', jsonb_array_length(v_rows),
        'items',       (select string_agg((x->>'qty') || '× ' || (x->>'item_name'), ', ')
                        from (select x from jsonb_array_elements(v_rows) x limit 3) first3)
      )
    );
  end if;

  -- total was just refreshed by trg_recalc_order_total — read it back.
  return jsonb_build_object(
    'order_id',  v_order_id,
    'order_num', v_order_num,
    'is_new',    v_is_new,
    'items',     coalesce(v_items, '[]'::jsonb),
    'total',     (select total from public.orders where id = v_order_id)
  );
end $function$;

-- Orders: a restaurant session can open tables and tidy open ones; money
-- fields and closed orders are kept by the server.
CREATE OR REPLACE FUNCTION public.guard_orders_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.status          := 'active';
    new.total           := 0;
    new.amount_paid     := 0;
    new.change_amount   := 0;
    new.paid_at         := null;
    new.payment_method  := null;
    new.print_count     := 0;
    new.print_log       := '[]'::jsonb;
    new.last_printed_at := null;
    if coalesce(new.source, 'staff') not in ('staff', 'takeout') then
      new.source := 'staff';
    end if;
    return new;
  end if;

  new.id             := old.id;
  new.restaurant_id  := old.restaurant_id;
  new.total          := old.total;
  new.amount_paid    := old.amount_paid;
  new.change_amount  := old.change_amount;
  new.paid_at        := old.paid_at;
  new.payment_method := old.payment_method;
  new.source         := old.source;
  new.created_at     := old.created_at;

  if old.status <> 'active' then
    if (new.status, new.table_number, new.guests, new.note, new.order_num, new.customer_name, new.customer_phone)
       is distinct from
       (old.status, old.table_number, old.guests, old.note, old.order_num, old.customer_name, old.customer_phone) then
      raise exception 'This order is closed.' using errcode = '42501';
    end if;
    return new;
  end if;

  if new.status is distinct from old.status then
    if new.status not in ('closed', 'cancelled') then
      raise exception 'Use the payment screen for this.' using errcode = '42501';
    end if;
    if exists (select 1 from public.order_items where order_id = old.id and status <> 'void') then
      raise exception 'This order still has items.' using errcode = '42501';
    end if;
  end if;
  return new;
end $function$;

-- Order lines: a restaurant session can move them through the kitchen,
-- approve or decline guest lines, and move lines between open tables.
CREATE OR REPLACE FUNCTION public.guard_order_items_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_rid uuid;
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  if (new.id, new.item_name, new.item_price, new.qty, new.menu_item_id, new.restaurant_id,
      new.created_at, new.voided_by, new.note, new.station_id)
     is distinct from
     (old.id, old.item_name, old.item_price, old.qty, old.menu_item_id, old.restaurant_id,
      old.created_at, old.voided_by, old.note, old.station_id) then
    raise exception 'Use the order screen for this change.' using errcode = '42501';
  end if;

  select o.restaurant_id into v_rid from public.orders o where o.id = old.order_id and o.status = 'active';
  if v_rid is null then
    raise exception 'This order is closed.' using errcode = '42501';
  end if;

  if new.order_id is distinct from old.order_id then
    if old.status = 'void' or not exists (
         select 1 from public.orders o
          where o.id = new.order_id and o.status = 'active' and o.restaurant_id = v_rid) then
      raise exception 'The other table is not open.' using errcode = '42501';
    end if;
  end if;

  if new.status is distinct from old.status then
    if not (   (old.status = 'pending' and new.status in ('sent', 'void'))
            or (old.status = 'sent'    and new.status in ('cooking', 'ready'))
            or (old.status = 'cooking' and new.status = 'ready')) then
      raise exception 'Use the order screen for this change.' using errcode = '42501';
    end if;
  end if;

  if new.void_reason is distinct from old.void_reason
     and not (old.status = 'pending' and new.status = 'void') then
    raise exception 'Use the order screen for this change.' using errcode = '42501';
  end if;
  return new;
end $function$;

drop trigger if exists guard_orders_write on public.orders;
create trigger guard_orders_write
  before insert or update on public.orders
  for each row execute function public.guard_orders_write();
drop trigger if exists guard_order_items_write on public.order_items;
create trigger guard_order_items_write
  before update on public.order_items
  for each row execute function public.guard_order_items_write();
revoke all on function public.guard_orders_write() from public, anon, authenticated;
revoke all on function public.guard_order_items_write() from public, anon, authenticated;

-- New lines go through send to kitchen; nothing is deleted from the browser.
revoke insert, delete, truncate on public.order_items from anon, authenticated;
revoke delete, truncate on public.orders from anon, authenticated;
revoke insert, update on public.order_items from anon;
revoke insert, update on public.orders from anon;
revoke insert, update, delete, truncate on public.table_recoveries from anon, authenticated;
