-- ============================================================
-- Day-close backups.
--  1. restaurant_backup_keys: the key pair that seals each restaurant's
--     backup files. New files are sealed with the public key; the private
--     key is kept only in a form the owner's backup password opens.
--     Server only (no anon / authenticated access).
--  2. Notification triggers stay quiet while a backup is being restored
--     (old deliveries and stock levels must not alert anyone again).
--  3. restore_day_backup(): puts a backup's rows back for ONE restaurant,
--     in one transaction. Called only by the server, after it has checked
--     the owner (password + owner PIN) and opened the file. p_apply = false
--     runs everything and rolls it back, to show what would change.
-- ============================================================

create table if not exists public.restaurant_backup_keys (
  restaurant_id   uuid primary key references public.restaurants(id) on delete cascade,
  key_id          text not null,
  public_key      text not null,
  private_key_enc jsonb not null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
alter table public.restaurant_backup_keys enable row level security;
revoke all on public.restaurant_backup_keys from public, anon, authenticated;
grant select, insert, update, delete on public.restaurant_backup_keys to service_role;

-- ── 2. quiet while restoring ─────────────────────────────────────
create or replace function public.fn_delivery_order_placed_notify()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_order_num text;
begin
  if current_setting('clickgroup.restoring', true) = 'on' then
    return new;
  end if;

  select order_num into v_order_num from public.orders where id = new.order_id;

  insert into public.delivery_notifications (restaurant_id, delivery_order_id, recipient_type, type, message, payload)
  values (
    new.restaurant_id, new.id, 'restaurant', 'order_placed',
    'New delivery order' || coalesce(' #' || v_order_num, '') || ' from ' || coalesce(new.customer_name, 'a customer'),
    jsonb_build_object('order_num', v_order_num, 'customer_name', new.customer_name)
  );

  insert into public.delivery_notifications (restaurant_id, delivery_order_id, recipient_type, type, message, payload)
  values (
    new.restaurant_id, new.id, 'customer', 'order_placed',
    'Your order has been received and is awaiting confirmation.',
    jsonb_build_object('order_num', v_order_num)
  );

  return new;
end;
$function$;

create or replace function public.fn_delivery_status_notify()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_order_num text;
begin
  if new.status is not distinct from old.status then
    return new;
  end if;
  if current_setting('clickgroup.restoring', true) = 'on' then
    return new;
  end if;

  select order_num into v_order_num from public.orders where id = new.order_id;

  insert into public.delivery_notifications (restaurant_id, delivery_order_id, recipient_type, type, message, payload)
  values (
    new.restaurant_id, new.id, 'customer', 'status_changed',
    case new.status
      when 'confirmed'         then 'Your order has been confirmed and is being prepared.'
      when 'preparing'         then 'Your order is being prepared.'
      when 'out_for_delivery'  then 'Your order is on the way' || coalesce(' with ' || new.driver_name, '') || '!'
      when 'delivered'         then 'Your order has been delivered. Enjoy your meal!'
      when 'cancelled'         then 'Your order was cancelled.'
      else 'Your order status was updated to ' || new.status
    end,
    jsonb_build_object('status', new.status, 'order_num', v_order_num, 'driver_name', new.driver_name)
  );

  insert into public.delivery_notifications (restaurant_id, delivery_order_id, recipient_type, type, message, payload)
  values (
    new.restaurant_id, new.id, 'restaurant',
    case new.status when 'cancelled' then 'cancelled' else 'status_changed' end,
    'Order ' || coalesce('#' || v_order_num, '') || ' → ' || new.status,
    jsonb_build_object('status', new.status, 'order_num', v_order_num)
  );

  if new.driver_id is not null and new.status in ('preparing', 'out_for_delivery') then
    insert into public.delivery_notifications (restaurant_id, delivery_order_id, recipient_type, type, message, payload)
    values (
      new.restaurant_id, new.id, 'driver',
      case new.status when 'preparing' then 'driver_assigned' else 'out_for_delivery' end,
      case new.status
        when 'preparing' then 'New delivery assigned: ' || coalesce(new.customer_name, 'a customer')
        else 'Order ready for pickup: ' || coalesce(new.customer_name, 'a customer')
      end,
      jsonb_build_object('status', new.status, 'order_num', v_order_num, 'driver_id', new.driver_id)
    );
  end if;

  perform pg_notify(
    'delivery_status_changed',
    jsonb_build_object(
      'restaurant_id', new.restaurant_id,
      'delivery_order_id', new.id,
      'order_id', new.order_id,
      'status', new.status,
      'driver_id', new.driver_id
    )::text
  );

  return new;
end;
$function$;

create or replace function public.fn_inventory_stock_notify()
 returns trigger
 language plpgsql
as $function$
declare
  v_low_threshold numeric;
  v_effective_min numeric;
  v_item_name     text;
begin
  if new.current_stock is not distinct from old.current_stock then
    return new;
  end if;
  if current_setting('clickgroup.restoring', true) = 'on' then
    return new;
  end if;

  v_item_name := new.name;

  -- restaurant-level default low-stock threshold (falls back to 5 if unset)
  select coalesce((r.settings->>'inventory_low_threshold')::numeric, 5)
  into v_low_threshold
  from public.restaurants r
  where r.id = new.restaurant_id;

  v_effective_min := greatest(coalesce(new.min_stock, 0), coalesce(v_low_threshold, 0));

  -- ── Stock went DOWN (deduction / sale) ──────────────────────────────────
  if new.current_stock < old.current_stock then

    if new.current_stock <= 0 and old.current_stock > 0 then
      insert into public.inventory_notifications
        (restaurant_id, inventory_item_id, type, severity, message, metadata)
      values (
        new.restaurant_id, new.id, 'out_of_stock', 'critical',
        v_item_name || ' is now out of stock',
        jsonb_build_object('current_stock', new.current_stock, 'previous_stock', old.current_stock)
      );

    elsif new.current_stock <= v_effective_min and old.current_stock > v_effective_min then
      insert into public.inventory_notifications
        (restaurant_id, inventory_item_id, type, severity, message, metadata)
      values (
        new.restaurant_id, new.id, 'low_stock', 'warning',
        v_item_name || ' is running low (' || new.current_stock || ' left)',
        jsonb_build_object('current_stock', new.current_stock, 'min_stock', v_effective_min)
      );
    end if;

    -- Rapid depletion: a single deduction event that alone exceeds 3x the
    -- item's known average daily usage. Requires avg_daily_usage to already
    -- be seeded (see fn_deduct_inventory_for_order) — skips cold-start items.
    if coalesce(new.avg_daily_usage, 0) > 0
       and (old.current_stock - new.current_stock) > (new.avg_daily_usage * 3)
    then
      insert into public.inventory_notifications
        (restaurant_id, inventory_item_id, type, severity, message, metadata)
      values (
        new.restaurant_id, new.id, 'rapid_depletion', 'warning',
        v_item_name || ' is depleting faster than usual',
        jsonb_build_object(
          'deducted', old.current_stock - new.current_stock,
          'avg_daily_usage', new.avg_daily_usage
        )
      );
    end if;

  -- ── Stock went UP (manual restock / adjustment) ─────────────────────────
  elsif new.current_stock > old.current_stock then
    insert into public.inventory_notifications
      (restaurant_id, inventory_item_id, type, severity, message, metadata)
    values (
      new.restaurant_id, new.id, 'restock', 'info',
      v_item_name || ' was restocked (+' || (new.current_stock - old.current_stock) || ')',
      jsonb_build_object('current_stock', new.current_stock, 'previous_stock', old.current_stock)
    );
  end if;

  return new;
end;
$function$;

-- ── 3. restore ───────────────────────────────────────────────────
create or replace function public.restore_day_backup(p_rid uuid, p_tables jsonb, p_apply boolean default false)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  -- Parents before children. Nothing outside this list is ever written.
  v_tables text[] := array[
    'restaurant_roles', 'kds_stations', 'table_groups', 'tables', 'floor_elements',
    'menu_categories', 'menu_items', 'menu_modifiers', 'modifier_options', 'menu_item_modifiers',
    'inventory_units', 'inventory_categories', 'inventory_items', 'menu_item_ingredients',
    'staff', 'customers', 'members', 'discounts', 'discount_codes', 'combo_discounts',
    'payment_methods', 'surcharges', 'currencies', 'void_reasons', 'kitchen_notes',
    'delivery_zones', 'events_offers', 'printers', 'receipt_settings',
    'invoice_number_settings', 'order_number_settings', 'menu_template_settings',
    'whatsapp_templates', 'reservations', 'pay_later', 'pay_later_payments',
    'orders', 'order_items', 'invoices', 'expenses', 'delivery_orders', 'customer_feedback'];
  -- One row per restaurant (unique restaurant_id): restored onto the existing row.
  v_single text[] := array['invoice_number_settings', 'order_number_settings', 'receipt_settings', 'menu_template_settings'];
  -- Columns never taken from a file.
  v_never text[] := array['restaurant_id', 'pin', 'qr_token'];
  -- Every reference a row can hold: child|column|parent. The parent must be this restaurant's.
  v_refs text[] := array[
    'customer_feedback|order_id|orders', 'delivery_orders|driver_id|staff', 'delivery_orders|order_id|orders',
    'floor_elements|group_id|table_groups', 'inventory_items|category_id|inventory_categories',
    'inventory_items|unit_id|inventory_units', 'invoices|customer_id|customers', 'invoices|order_id|orders',
    'menu_item_ingredients|inventory_item_id|inventory_items', 'menu_item_ingredients|menu_item_id|menu_items',
    'menu_items|category_id|menu_categories', 'menu_categories|station_id|kds_stations',
    'modifier_options|modifier_id|menu_modifiers', 'menu_item_modifiers|item_id|menu_items',
    'menu_item_modifiers|modifier_id|menu_modifiers', 'order_items|menu_item_id|menu_items',
    'order_items|order_id|orders', 'order_items|station_id|kds_stations', 'reservations|table_id|tables',
    'staff|role_id|restaurant_roles', 'tables|group_id|table_groups', 'pay_later_payments|pay_later_id|pay_later'];
  -- Restaurant settings the seller or the sign-in owns.
  v_protected_settings text[] := array['modules', 'owner_name', 'password', 'owner_pin'];

  t text; r text; v_child text; v_col text; v_parent text;
  v_rows jsonb; v_row jsonb; v_rest jsonb;
  v_tcols text[]; v_cols text[]; v_has_rid boolean;
  v_list text; v_sel text; v_upd text; v_guard text; v_sql text;
  v_ids uuid[]; v_n bigint; v_inserted boolean;
  v_ins int; v_updn int; v_skip int; v_total bigint := 0;
  v_counts jsonb := '{}'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
begin
  if p_rid is null or not exists (select 1 from public.restaurants where id = p_rid) then
    raise exception 'Restaurant not found.' using errcode = 'CG404';
  end if;
  if jsonb_typeof(p_tables) is distinct from 'object' then
    raise exception 'Backup has no tables.' using errcode = 'CG400';
  end if;
  if exists (select 1 from jsonb_object_keys(p_tables) k where k <> all(v_tables) and k <> 'restaurants') then
    raise exception 'Backup holds data that cannot be restored.' using errcode = 'CG400';
  end if;

  -- ── checks, before anything is written ──
  foreach t in array v_tables loop
    v_rows := p_tables->t;
    continue when v_rows is null;
    if jsonb_typeof(v_rows) <> 'array' then
      raise exception 'Backup table % is not a list.', t using errcode = 'CG400';
    end if;
    v_total := v_total + jsonb_array_length(v_rows);
    if t = 'menu_item_modifiers' then continue; end if;

    -- every row has an id (a bad id stops here with a type error)
    if exists (select 1 from jsonb_array_elements(v_rows) e where coalesce(e->>'id', '') = '') then
      raise exception 'Backup table % has a row without an id.', t using errcode = 'CG400';
    end if;
    v_ids := array(select (e->>'id')::uuid from jsonb_array_elements(v_rows) e);

    -- an id that already exists must be this restaurant's
    if t = 'modifier_options' then
      select count(*) into v_n from public.modifier_options o join public.menu_modifiers m on m.id = o.modifier_id
       where o.id = any(v_ids) and m.restaurant_id <> p_rid;
    elsif t = 'pay_later_payments' then
      select count(*) into v_n from public.pay_later_payments x join public.pay_later p on p.id = x.pay_later_id
       where x.id = any(v_ids) and p.restaurant_id <> p_rid;
    elsif t = 'order_items' then
      select count(*) into v_n from public.order_items x left join public.orders o on o.id = x.order_id
       where x.id = any(v_ids) and o.restaurant_id is distinct from p_rid;
    else
      execute format('select count(*) from public.%I x where x.id = any($1) and x.restaurant_id is distinct from $2', t)
        into v_n using v_ids, p_rid;
    end if;
    if v_n > 0 then
      raise exception 'Backup has % row(s) in % that belong to another restaurant.', v_n, t using errcode = 'CG403';
    end if;
  end loop;

  if v_total > 200000 then
    raise exception 'Backup is too large to restore here.' using errcode = 'CG400';
  end if;

  -- every reference points at this restaurant's data (or at nothing yet)
  foreach r in array v_refs loop
    v_child := split_part(r, '|', 1); v_col := split_part(r, '|', 2); v_parent := split_part(r, '|', 3);
    continue when p_tables->v_child is null;
    execute format(
      'select count(*) from jsonb_array_elements($1) e join public.%I p on p.id = (e->>%L)::uuid
        where e->>%L is not null and p.restaurant_id is distinct from $2', v_parent, v_col, v_col)
      into v_n using p_tables->v_child, p_rid;
    if v_n > 0 then
      raise exception 'Backup links % to another restaurant''s data.', v_child using errcode = 'CG403';
    end if;
  end loop;

  v_rest := p_tables->'restaurants'->0;
  if v_rest is not null and (v_rest->>'id') is distinct from p_rid::text then
    raise exception 'This backup is from another restaurant.' using errcode = 'CG403';
  end if;

  -- ── write (or try, and roll back) ──
  perform set_config('clickgroup.restoring', 'on', true);
  begin
    if v_rest is not null then
      update public.restaurants x
         set name     = coalesce(nullif(v_rest->>'name', ''), x.name),
             phone    = coalesce(v_rest->>'phone', x.phone),
             address  = coalesce(v_rest->>'address', x.address),
             logo_url = coalesce(v_rest->>'logo_url', x.logo_url),
             settings = coalesce(x.settings, '{}'::jsonb)
                        || (coalesce(v_rest->'settings', '{}'::jsonb) - v_protected_settings)
       where x.id = p_rid;
      v_counts := v_counts || jsonb_build_object('restaurants', jsonb_build_object('insert', 0, 'update', 1, 'skip', 0));
    end if;

    foreach t in array v_tables loop
      v_rows := p_tables->t;
      continue when v_rows is null or jsonb_array_length(v_rows) = 0;
      v_ins := 0; v_updn := 0; v_skip := 0;
      v_tcols := array(select column_name::text from information_schema.columns
                        where table_schema = 'public' and table_name = t and is_generated = 'NEVER');
      v_has_rid := 'restaurant_id' = any(v_tcols);

      for v_row in select e from jsonb_array_elements(v_rows) e loop
        v_cols := array(select k from jsonb_object_keys(v_row) k where k = any(v_tcols) and k <> all(v_never));
        continue when cardinality(v_cols) = 0;
        v_list := (select string_agg(quote_ident(c), ', ') from unnest(v_cols) c);
        v_sel  := (select string_agg('r.' || quote_ident(c), ', ') from unnest(v_cols) c);
        v_upd  := coalesce((select string_agg(format('%1$I = excluded.%1$I', c), ', ') from unnest(v_cols) c where c <> 'id'),
                           'id = excluded.id');
        v_guard := case t
          when 'modifier_options' then 'exists (select 1 from public.menu_modifiers m where m.id = x.modifier_id and m.restaurant_id = $2)'
          when 'pay_later_payments' then 'exists (select 1 from public.pay_later p where p.id = x.pay_later_id and p.restaurant_id = $2)'
          when 'order_items' then 'exists (select 1 from public.orders o where o.id = x.order_id and o.restaurant_id = $2)'
          else 'x.restaurant_id = $2' end;

        if t = 'menu_item_modifiers' then
          v_sql := 'insert into public.menu_item_modifiers (item_id, modifier_id)
                    select r.item_id, r.modifier_id from jsonb_populate_record(null::public.menu_item_modifiers, $1) r
                    on conflict (item_id, modifier_id) do nothing returning true';
        elsif t = any(v_single) then
          -- restore onto this restaurant's existing row if there is one
          execute format('select count(*) from public.%I where restaurant_id = $1', t) into v_n using p_rid;
          if v_n > 0 then
            v_upd := (select string_agg(format('%1$I = r.%1$I', c), ', ') from unnest(v_cols) c where c <> 'id');
            continue when v_upd is null;
            v_sql := format('update public.%I x set %s from jsonb_populate_record(null::public.%I, $1) r
                              where x.restaurant_id = $2 returning false', t, v_upd, t);
          else
            v_sql := format('insert into public.%I as x (%s, restaurant_id) select %s, $2 from jsonb_populate_record(null::public.%I, $1) r
                             returning true', t, v_list, v_sel, t);
          end if;
        elsif v_has_rid then
          v_sql := format('insert into public.%I as x (%s, restaurant_id) select %s, $2 from jsonb_populate_record(null::public.%I, $1) r
                           on conflict (id) do update set %s where %s returning (xmax = 0)', t, v_list, v_sel, t, v_upd, v_guard);
        else
          v_sql := format('insert into public.%I as x (%s) select %s from jsonb_populate_record(null::public.%I, $1) r
                           on conflict (id) do update set %s where %s returning (xmax = 0)', t, v_list, v_sel, t, v_upd, v_guard);
        end if;

        begin
          v_inserted := null;
          execute v_sql into v_inserted using v_row, p_rid;
          if v_inserted then
            v_ins := v_ins + 1;
          elsif v_inserted is not null or t = 'menu_item_modifiers' then
            v_updn := v_updn + 1;
          else
            -- conflict with a row the guard refused: never expected after the checks above
            raise exception 'Backup row in % belongs to another restaurant.', t using errcode = 'CG403';
          end if;
        exception
          when unique_violation or foreign_key_violation or check_violation or not_null_violation then
            v_skip := v_skip + 1;
            if jsonb_array_length(v_skipped) < 50 then
              v_skipped := v_skipped || jsonb_build_object('table', t, 'id', v_row->>'id', 'reason', sqlerrm);
            end if;
        end;
      end loop;

      v_counts := v_counts || jsonb_build_object(t, jsonb_build_object('insert', v_ins, 'update', v_updn, 'skip', v_skip));
    end loop;

    if not p_apply then
      raise exception 'preview only' using errcode = 'CG001';
    end if;
  exception when sqlstate 'CG001' then
    null; -- preview: everything above is rolled back, the counts stay
  end;

  return jsonb_build_object('applied', p_apply, 'counts', v_counts, 'skipped', v_skipped);
end
$function$;

revoke all on function public.restore_day_backup(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.restore_day_backup(uuid, jsonb, boolean) to service_role;
