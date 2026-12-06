-- ============================================================
-- 20261205_10 — order lines and orders: what a restaurant session may change
-- ============================================================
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
