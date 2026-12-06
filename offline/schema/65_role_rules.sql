-- ============================================================
-- Role-aware rules for signed-in devices
-- (same as supabase/migrations/20261205_14_role_rules_helpers.sql
--  + 20261205_15_role_rules.sql).
--
-- Offline differences:
--  - pos_current() does not check restaurants.status (the licence does).
--  - The customer display channel and the storage rules are enforced by the
--    gateway (offline/runtime/realtime.cjs, storage.cjs) with the same
--    helpers: offline has no realtime.messages / storage.objects tables.
-- ============================================================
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

-- ── Rules per table ──────────────────────────────────────────────
-- Role-aware rules for signed-in devices (see 20261205_14 helpers).
--
-- Replaces the "same restaurant" rules with one rule per table and operation:
-- reads and writes need a live sign-in of the restaurant, writes need the
-- role permission of the screen that makes them, and module tables need the
-- plan module. Guest (anon) rules are unchanged.

-- drop the old signed-in rules (anon-only rules stay)
do $$
declare p record;
begin
  for p in select tablename, policyname from pg_policies
            where schemaname = 'public'
              and tablename = any (array['audit_logs', 'combo_discounts', 'currencies', 'customer_feedback', 'customers', 'delivery_notifications', 'delivery_orders', 'delivery_zones', 'discount_codes', 'discounts', 'events_offers', 'expenses', 'floor_elements', 'inventory_categories', 'inventory_items', 'inventory_notifications', 'inventory_units', 'invoice_number_settings', 'invoices', 'kds_station_categories', 'kds_stations', 'kitchen_notes', 'members', 'menu_categories', 'menu_item_ingredients', 'menu_item_modifiers', 'menu_items', 'menu_modifiers', 'menu_template_settings', 'modifier_options', 'order_items', 'order_number_settings', 'orders', 'pay_later', 'pay_later_payments', 'payment_methods', 'printer_categories', 'printers', 'push_subscriptions', 'receipt_settings', 'reservations', 'restaurant_roles', 'restaurant_users', 'restaurants', 'role_messages', 'staff', 'surcharges', 'table_groups', 'table_recoveries', 'tables', 'void_reasons', 'waiter_calls', 'whatsapp_logs', 'whatsapp_templates'])
              and roles <> '{anon}'::name[]
  loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

create policy audit_logs_select on public.audit_logs for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['settings.audit_log', 'dashboard.btn_audit_log'])));

create policy combo_discounts_select on public.combo_discounts for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));
create policy combo_discounts_insert on public.combo_discounts for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.combo_discount')));
create policy combo_discounts_update on public.combo_discounts for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.combo_discount')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.combo_discount')));
create policy combo_discounts_delete on public.combo_discounts for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.combo_discount')));

create policy currencies_select on public.currencies for select to authenticated
  using (restaurant_id = (select public.pos_rid()));
create policy currencies_insert on public.currencies for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.payment_method')));
create policy currencies_update on public.currencies for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.payment_method')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.payment_method')));
create policy currencies_delete on public.currencies for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.payment_method')));

create policy customer_feedback_select on public.customer_feedback for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.customer')));
create policy customer_feedback_insert on public.customer_feedback for insert to authenticated
  with check (restaurant_id = (select public.pos_rid()));

create policy customers_select on public.customers for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['settings.customer', 'dashboard.customer', 'delivery', 'settings.whatsapp'])));
create policy customers_insert on public.customers for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['settings.customer', 'dashboard.customer', 'delivery'])));
create policy customers_update on public.customers for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['settings.customer', 'dashboard.customer', 'delivery'])))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['settings.customer', 'dashboard.customer', 'delivery'])));
create policy customers_delete on public.customers for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.customer')));

create policy delivery_notifications_select on public.delivery_notifications for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['delivery', 'manage_delivery', 'driver_screen', 'settings.delivery'])));

create policy delivery_orders_select on public.delivery_orders for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['delivery', 'manage_delivery', 'driver_screen', 'settings.delivery', 'dashboard.btn_delivery'])));
create policy delivery_orders_update on public.delivery_orders for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['delivery', 'manage_delivery', 'driver_screen', 'settings.delivery']))
          and (select public.has_module('delivery')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['delivery', 'manage_delivery', 'driver_screen', 'settings.delivery']))
          and (select public.has_module('delivery')));

create policy delivery_zones_select on public.delivery_zones for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));
create policy delivery_zones_insert on public.delivery_zones for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.delivery'))
          and (select public.has_module('delivery')));
create policy delivery_zones_update on public.delivery_zones for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.delivery'))
          and (select public.has_module('delivery')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.delivery'))
          and (select public.has_module('delivery')));
create policy delivery_zones_delete on public.delivery_zones for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.delivery'))
          and (select public.has_module('delivery')));

create policy discount_codes_select on public.discount_codes for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.online_menu')));

create policy discounts_select on public.discounts for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));
create policy discounts_insert on public.discounts for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.discount')));
create policy discounts_update on public.discounts for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.discount')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.discount')));
create policy discounts_delete on public.discounts for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.discount')));

create policy events_offers_select on public.events_offers for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));
create policy events_offers_insert on public.events_offers for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.event_offer')));
create policy events_offers_update on public.events_offers for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.event_offer')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.event_offer')));
create policy events_offers_delete on public.events_offers for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.event_offer')));

create policy expenses_select on public.expenses for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['finance', 'dashboard.btn_reports']))
          and (select public.has_module('expense')));
create policy expenses_insert on public.expenses for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('finance.expense'))
          and (select public.has_module('expense')));
create policy expenses_update on public.expenses for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('finance.expense'))
          and (select public.has_module('expense')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('finance.expense'))
          and (select public.has_module('expense')));
create policy expenses_delete on public.expenses for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('finance.expense'))
          and (select public.has_module('expense')));

create policy floor_elements_select on public.floor_elements for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));
create policy floor_elements_insert on public.floor_elements for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['dashboard.btn_settings', 'menu.table'])));
create policy floor_elements_update on public.floor_elements for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['dashboard.btn_settings', 'menu.table'])))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['dashboard.btn_settings', 'menu.table'])));
create policy floor_elements_delete on public.floor_elements for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['dashboard.btn_settings', 'menu.table'])));

create policy inventory_categories_select on public.inventory_categories for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_module('inventory')));
create policy inventory_categories_insert on public.inventory_categories for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.inventory'))
          and (select public.has_module('inventory')));
create policy inventory_categories_update on public.inventory_categories for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.inventory'))
          and (select public.has_module('inventory')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.inventory'))
          and (select public.has_module('inventory')));
create policy inventory_categories_delete on public.inventory_categories for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.inventory'))
          and (select public.has_module('inventory')));

create policy inventory_items_select on public.inventory_items for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_module('inventory')));
create policy inventory_items_insert on public.inventory_items for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.inventory'))
          and (select public.has_module('inventory')));
create policy inventory_items_update on public.inventory_items for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['settings.inventory', 'delivery', 'manage_delivery']))
          and (select public.has_module('inventory')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['settings.inventory', 'delivery', 'manage_delivery']))
          and (select public.has_module('inventory')));
create policy inventory_items_delete on public.inventory_items for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.inventory'))
          and (select public.has_module('inventory')));

create policy inventory_notifications_select on public.inventory_notifications for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_module('inventory')));
create policy inventory_notifications_update on public.inventory_notifications for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['settings.inventory', 'dashboard.btn_inventory_bell']))
          and (select public.has_module('inventory')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['settings.inventory', 'dashboard.btn_inventory_bell']))
          and (select public.has_module('inventory')));

create policy inventory_units_select on public.inventory_units for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_module('inventory')));
create policy inventory_units_insert on public.inventory_units for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.inventory'))
          and (select public.has_module('inventory')));
create policy inventory_units_update on public.inventory_units for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.inventory'))
          and (select public.has_module('inventory')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.inventory'))
          and (select public.has_module('inventory')));
create policy inventory_units_delete on public.inventory_units for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.inventory'))
          and (select public.has_module('inventory')));

create policy invoice_number_settings_select on public.invoice_number_settings for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));
create policy invoice_number_settings_insert on public.invoice_number_settings for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['menu.invoice_number', 'finance.receipt'])));
create policy invoice_number_settings_update on public.invoice_number_settings for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['menu.invoice_number', 'finance.receipt'])))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['menu.invoice_number', 'finance.receipt'])));
create policy invoice_number_settings_delete on public.invoice_number_settings for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['menu.invoice_number', 'finance.receipt'])));

create policy invoices_select on public.invoices for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['finance', 'dashboard.receipt', 'dashboard.btn_reports', 'dashboard.pay', 'delivery', 'manage_delivery', 'takeout'])));

create policy kds_station_categories_select on public.kds_station_categories for select to authenticated
  using (exists (select 1 from public.kds_stations x where x.id = kds_station_categories.station_id and x.restaurant_id = (select public.pos_staff_rid()))
          and exists (select 1 from public.menu_categories y where y.id = kds_station_categories.category_id and y.restaurant_id = (select public.pos_staff_rid())));
create policy kds_station_categories_insert on public.kds_station_categories for insert to authenticated
  with check (exists (select 1 from public.kds_stations x where x.id = kds_station_categories.station_id and x.restaurant_id = (select public.pos_staff_rid()))
          and exists (select 1 from public.menu_categories y where y.id = kds_station_categories.category_id and y.restaurant_id = (select public.pos_staff_rid()))
          and (select public.has_any_perm(array['settings.device', 'settings.kds_monitor']))
          and (select public.has_module('kds')));
create policy kds_station_categories_update on public.kds_station_categories for update to authenticated
  using (exists (select 1 from public.kds_stations x where x.id = kds_station_categories.station_id and x.restaurant_id = (select public.pos_staff_rid()))
          and exists (select 1 from public.menu_categories y where y.id = kds_station_categories.category_id and y.restaurant_id = (select public.pos_staff_rid()))
          and (select public.has_any_perm(array['settings.device', 'settings.kds_monitor']))
          and (select public.has_module('kds')))
  with check (exists (select 1 from public.kds_stations x where x.id = kds_station_categories.station_id and x.restaurant_id = (select public.pos_staff_rid()))
          and exists (select 1 from public.menu_categories y where y.id = kds_station_categories.category_id and y.restaurant_id = (select public.pos_staff_rid()))
          and (select public.has_any_perm(array['settings.device', 'settings.kds_monitor']))
          and (select public.has_module('kds')));
create policy kds_station_categories_delete on public.kds_station_categories for delete to authenticated
  using (exists (select 1 from public.kds_stations x where x.id = kds_station_categories.station_id and x.restaurant_id = (select public.pos_staff_rid()))
          and exists (select 1 from public.menu_categories y where y.id = kds_station_categories.category_id and y.restaurant_id = (select public.pos_staff_rid()))
          and (select public.has_any_perm(array['settings.device', 'settings.kds_monitor']))
          and (select public.has_module('kds')));

create policy kds_stations_select on public.kds_stations for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));
create policy kds_stations_insert on public.kds_stations for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['settings.device', 'settings.kds_monitor']))
          and (select public.has_module('kds')));
create policy kds_stations_update on public.kds_stations for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['settings.device', 'settings.kds_monitor']))
          and (select public.has_module('kds')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['settings.device', 'settings.kds_monitor']))
          and (select public.has_module('kds')));
create policy kds_stations_delete on public.kds_stations for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['settings.device', 'settings.kds_monitor']))
          and (select public.has_module('kds')));

create policy kitchen_notes_select on public.kitchen_notes for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));
create policy kitchen_notes_insert on public.kitchen_notes for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.kitchen_note')));
create policy kitchen_notes_update on public.kitchen_notes for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.kitchen_note')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.kitchen_note')));
create policy kitchen_notes_delete on public.kitchen_notes for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.kitchen_note')));

create policy members_select on public.members for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['settings.member', 'dashboard.member', 'settings.whatsapp']))
          and (select public.has_module('member')));
create policy members_insert on public.members for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.member'))
          and (select public.has_module('member')));
create policy members_update on public.members for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.member'))
          and (select public.has_module('member')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.member'))
          and (select public.has_module('member')));
create policy members_delete on public.members for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.member'))
          and (select public.has_module('member')));

create policy menu_categories_select on public.menu_categories for select to authenticated
  using (restaurant_id = (select public.pos_rid()));
create policy menu_categories_insert on public.menu_categories for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['menu.category', 'menu.item'])));
create policy menu_categories_update on public.menu_categories for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['menu.category', 'menu.item'])))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['menu.category', 'menu.item'])));
create policy menu_categories_delete on public.menu_categories for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['menu.category', 'menu.item'])));

create policy menu_item_ingredients_select on public.menu_item_ingredients for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));
create policy menu_item_ingredients_insert on public.menu_item_ingredients for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.item')));
create policy menu_item_ingredients_update on public.menu_item_ingredients for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.item')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.item')));
create policy menu_item_ingredients_delete on public.menu_item_ingredients for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.item')));

create policy menu_item_modifiers_select on public.menu_item_modifiers for select to authenticated
  using (exists (select 1 from public.menu_items x where x.id = menu_item_modifiers.item_id and x.restaurant_id = (select public.pos_rid()))
          and exists (select 1 from public.menu_modifiers y where y.id = menu_item_modifiers.modifier_id and y.restaurant_id = (select public.pos_rid())));
create policy menu_item_modifiers_insert on public.menu_item_modifiers for insert to authenticated
  with check (exists (select 1 from public.menu_items x where x.id = menu_item_modifiers.item_id and x.restaurant_id = (select public.pos_staff_rid()))
          and exists (select 1 from public.menu_modifiers y where y.id = menu_item_modifiers.modifier_id and y.restaurant_id = (select public.pos_staff_rid()))
          and (select public.has_perm('menu.item')));
create policy menu_item_modifiers_update on public.menu_item_modifiers for update to authenticated
  using (exists (select 1 from public.menu_items x where x.id = menu_item_modifiers.item_id and x.restaurant_id = (select public.pos_staff_rid()))
          and exists (select 1 from public.menu_modifiers y where y.id = menu_item_modifiers.modifier_id and y.restaurant_id = (select public.pos_staff_rid()))
          and (select public.has_perm('menu.item')))
  with check (exists (select 1 from public.menu_items x where x.id = menu_item_modifiers.item_id and x.restaurant_id = (select public.pos_staff_rid()))
          and exists (select 1 from public.menu_modifiers y where y.id = menu_item_modifiers.modifier_id and y.restaurant_id = (select public.pos_staff_rid()))
          and (select public.has_perm('menu.item')));
create policy menu_item_modifiers_delete on public.menu_item_modifiers for delete to authenticated
  using (exists (select 1 from public.menu_items x where x.id = menu_item_modifiers.item_id and x.restaurant_id = (select public.pos_staff_rid()))
          and exists (select 1 from public.menu_modifiers y where y.id = menu_item_modifiers.modifier_id and y.restaurant_id = (select public.pos_staff_rid()))
          and (select public.has_perm('menu.item')));

create policy menu_items_select on public.menu_items for select to authenticated
  using (restaurant_id = (select public.pos_rid()));
create policy menu_items_insert on public.menu_items for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.item')));
create policy menu_items_update on public.menu_items for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.item')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.item')));
create policy menu_items_delete on public.menu_items for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.item')));

create policy menu_modifiers_select on public.menu_modifiers for select to authenticated
  using (restaurant_id = (select public.pos_rid()));
create policy menu_modifiers_insert on public.menu_modifiers for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.modifier')));
create policy menu_modifiers_update on public.menu_modifiers for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.modifier')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.modifier')));
create policy menu_modifiers_delete on public.menu_modifiers for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.modifier')));

create policy menu_template_settings_select on public.menu_template_settings for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));
create policy menu_template_settings_insert on public.menu_template_settings for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.online_menu')));
create policy menu_template_settings_update on public.menu_template_settings for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.online_menu')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.online_menu')));
create policy menu_template_settings_delete on public.menu_template_settings for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.online_menu')));

create policy modifier_options_select on public.modifier_options for select to authenticated
  using (exists (select 1 from public.menu_modifiers x where x.id = modifier_options.modifier_id and x.restaurant_id = (select public.pos_rid())));
create policy modifier_options_insert on public.modifier_options for insert to authenticated
  with check (exists (select 1 from public.menu_modifiers x where x.id = modifier_options.modifier_id and x.restaurant_id = (select public.pos_staff_rid()))
          and (select public.has_perm('menu.modifier')));
create policy modifier_options_update on public.modifier_options for update to authenticated
  using (exists (select 1 from public.menu_modifiers x where x.id = modifier_options.modifier_id and x.restaurant_id = (select public.pos_staff_rid()))
          and (select public.has_perm('menu.modifier')))
  with check (exists (select 1 from public.menu_modifiers x where x.id = modifier_options.modifier_id and x.restaurant_id = (select public.pos_staff_rid()))
          and (select public.has_perm('menu.modifier')));
create policy modifier_options_delete on public.modifier_options for delete to authenticated
  using (exists (select 1 from public.menu_modifiers x where x.id = modifier_options.modifier_id and x.restaurant_id = (select public.pos_staff_rid()))
          and (select public.has_perm('menu.modifier')));

create policy order_items_select on public.order_items for select to authenticated
  using (restaurant_id = (select public.pos_rid()));
create policy order_items_update on public.order_items for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid()))
  with check (restaurant_id = (select public.pos_staff_rid()));

create policy order_number_settings_select on public.order_number_settings for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));
create policy order_number_settings_insert on public.order_number_settings for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['menu.order_number', 'finance.receipt'])));
create policy order_number_settings_update on public.order_number_settings for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['menu.order_number', 'finance.receipt'])))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['menu.order_number', 'finance.receipt'])));
create policy order_number_settings_delete on public.order_number_settings for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['menu.order_number', 'finance.receipt'])));

create policy orders_select on public.orders for select to authenticated
  using (restaurant_id = (select public.pos_rid()));
create policy orders_insert on public.orders for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid()));
create policy orders_update on public.orders for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid()))
  with check (restaurant_id = (select public.pos_staff_rid()));

create policy pay_later_select on public.pay_later for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['finance.pay_later', 'dashboard.pay_later']))
          and (select public.has_module('pay_later')));

create policy pay_later_payments_select on public.pay_later_payments for select to authenticated
  using (exists (select 1 from public.pay_later x where x.id = pay_later_payments.pay_later_id and x.restaurant_id = (select public.pos_staff_rid()))
          and (select public.has_any_perm(array['finance.pay_later', 'dashboard.pay_later']))
          and (select public.has_module('pay_later')));

create policy payment_methods_select on public.payment_methods for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));
create policy payment_methods_insert on public.payment_methods for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.payment_method')));
create policy payment_methods_update on public.payment_methods for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.payment_method')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.payment_method')));
create policy payment_methods_delete on public.payment_methods for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.payment_method')));

create policy printer_categories_select on public.printer_categories for select to authenticated
  using (exists (select 1 from public.printers x where x.id = printer_categories.printer_id and x.restaurant_id = (select public.pos_staff_rid()))
          and exists (select 1 from public.menu_categories y where y.id = printer_categories.category_id and y.restaurant_id = (select public.pos_staff_rid())));
create policy printer_categories_insert on public.printer_categories for insert to authenticated
  with check (exists (select 1 from public.printers x where x.id = printer_categories.printer_id and x.restaurant_id = (select public.pos_staff_rid()))
          and exists (select 1 from public.menu_categories y where y.id = printer_categories.category_id and y.restaurant_id = (select public.pos_staff_rid()))
          and (select public.has_perm('settings.device')));
create policy printer_categories_update on public.printer_categories for update to authenticated
  using (exists (select 1 from public.printers x where x.id = printer_categories.printer_id and x.restaurant_id = (select public.pos_staff_rid()))
          and exists (select 1 from public.menu_categories y where y.id = printer_categories.category_id and y.restaurant_id = (select public.pos_staff_rid()))
          and (select public.has_perm('settings.device')))
  with check (exists (select 1 from public.printers x where x.id = printer_categories.printer_id and x.restaurant_id = (select public.pos_staff_rid()))
          and exists (select 1 from public.menu_categories y where y.id = printer_categories.category_id and y.restaurant_id = (select public.pos_staff_rid()))
          and (select public.has_perm('settings.device')));
create policy printer_categories_delete on public.printer_categories for delete to authenticated
  using (exists (select 1 from public.printers x where x.id = printer_categories.printer_id and x.restaurant_id = (select public.pos_staff_rid()))
          and exists (select 1 from public.menu_categories y where y.id = printer_categories.category_id and y.restaurant_id = (select public.pos_staff_rid()))
          and (select public.has_perm('settings.device')));

create policy printers_select on public.printers for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));
create policy printers_insert on public.printers for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.device')));
create policy printers_update on public.printers for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.device')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.device')));
create policy printers_delete on public.printers for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.device')));

create policy push_subscriptions_select on public.push_subscriptions for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));
create policy push_subscriptions_insert on public.push_subscriptions for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid()));
create policy push_subscriptions_update on public.push_subscriptions for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid()))
  with check (restaurant_id = (select public.pos_staff_rid()));
create policy push_subscriptions_delete on public.push_subscriptions for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));

create policy receipt_settings_select on public.receipt_settings for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));
create policy receipt_settings_insert on public.receipt_settings for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('finance.receipt')));
create policy receipt_settings_update on public.receipt_settings for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('finance.receipt')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('finance.receipt')));
create policy receipt_settings_delete on public.receipt_settings for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('finance.receipt')));

create policy reservations_select on public.reservations for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_module('reservation')));
create policy reservations_insert on public.reservations for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['settings.reservation', 'dashboard.access']))
          and (select public.has_module('reservation')));
create policy reservations_update on public.reservations for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['settings.reservation', 'dashboard.access']))
          and (select public.has_module('reservation')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_any_perm(array['settings.reservation', 'dashboard.access']))
          and (select public.has_module('reservation')));
create policy reservations_delete on public.reservations for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.reservation'))
          and (select public.has_module('reservation')));

create policy restaurant_roles_select on public.restaurant_roles for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));

create policy restaurant_users_select on public.restaurant_users for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));

create policy restaurants_select on public.restaurants for select to authenticated
  using (id = (select public.pos_rid()));
create policy restaurants_update on public.restaurants for update to authenticated
  using (id = (select public.pos_staff_rid())
          and (select public.has_perm('settings')))
  with check (id = (select public.pos_staff_rid())
          and (select public.has_perm('settings')));

create policy role_messages_select on public.role_messages for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));
create policy role_messages_insert on public.role_messages for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.users')));

create policy staff_select on public.staff for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));

create policy surcharges_select on public.surcharges for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));
create policy surcharges_insert on public.surcharges for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.surcharge')));
create policy surcharges_update on public.surcharges for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.surcharge')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.surcharge')));
create policy surcharges_delete on public.surcharges for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.surcharge')));

create policy table_groups_select on public.table_groups for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));
create policy table_groups_insert on public.table_groups for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.table_group')));
create policy table_groups_update on public.table_groups for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.table_group')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.table_group')));
create policy table_groups_delete on public.table_groups for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.table_group')));

create policy table_recoveries_select on public.table_recoveries for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('finance.receipt')));

create policy tables_select on public.tables for select to authenticated
  using (restaurant_id = (select public.pos_rid()));
create policy tables_insert on public.tables for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.table')));
create policy tables_update on public.tables for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid()))
  with check (restaurant_id = (select public.pos_staff_rid()));
create policy tables_delete on public.tables for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.table')));

create policy void_reasons_select on public.void_reasons for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));
create policy void_reasons_insert on public.void_reasons for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.void_reason')));
create policy void_reasons_update on public.void_reasons for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.void_reason')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.void_reason')));
create policy void_reasons_delete on public.void_reasons for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('menu.void_reason')));

create policy waiter_calls_select on public.waiter_calls for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));
create policy waiter_calls_update on public.waiter_calls for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid()))
  with check (restaurant_id = (select public.pos_staff_rid()));

create policy whatsapp_logs_select on public.whatsapp_logs for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.whatsapp'))
          and (select public.has_module('whatsapp')));
create policy whatsapp_logs_insert on public.whatsapp_logs for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.whatsapp'))
          and (select public.has_module('whatsapp')));

create policy whatsapp_templates_select on public.whatsapp_templates for select to authenticated
  using (restaurant_id = (select public.pos_staff_rid()));
create policy whatsapp_templates_insert on public.whatsapp_templates for insert to authenticated
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.whatsapp'))
          and (select public.has_module('whatsapp')));
create policy whatsapp_templates_update on public.whatsapp_templates for update to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.whatsapp'))
          and (select public.has_module('whatsapp')))
  with check (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.whatsapp'))
          and (select public.has_module('whatsapp')));
create policy whatsapp_templates_delete on public.whatsapp_templates for delete to authenticated
  using (restaurant_id = (select public.pos_staff_rid())
          and (select public.has_perm('settings.whatsapp'))
          and (select public.has_module('whatsapp')));

-- New QR code for a table: needs the table settings permission.
create or replace function public.rotate_table_qr_token(p_table_id uuid)
returns text
language plpgsql
set search_path = public
as $$
declare
  v_token text;
begin
  if not public.has_perm('menu.table') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.tables
     set qr_token = replace(gen_random_uuid()::text, '-', ''), updated_at = now()
   where id = p_table_id
  returning qr_token into v_token;
  return v_token;
end $$;

-- Staff send to kitchen: a live owner/staff sign-in with the send permission.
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
    if not (p_restaurant_id = public.pos_staff_rid()
       and public.has_any_perm(array['dashboard.order.send_kitchen', 'takeout'])) then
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

create or replace function public.guest_assign_order_number(p_restaurant_id uuid, p_order_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_prefix text;
  v_num    int;
  v_ordnum text;
begin
  -- auth.uid() is null inside pos_send_to_kitchen / guest_place_delivery_order
  -- for a guest; those have already checked the restaurant themselves.
  if auth.uid() is not null
     and p_restaurant_id is distinct from public.pos_staff_rid() then
    raise exception 'guest_assign_order_number: not a member of this restaurant' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.orders where id = p_order_id and restaurant_id = p_restaurant_id
  ) then
    raise exception 'order % not found for restaurant %', p_order_id, p_restaurant_id;
  end if;
  select prefix, coalesce(current_num, start_num, 1)
    into v_prefix, v_num
  from public.order_number_settings
  where restaurant_id = p_restaurant_id
  for update;
  if not found then
    insert into public.order_number_settings (restaurant_id, prefix, start_num, current_num, reset_period)
      values (p_restaurant_id, 'ORD-', 1, 2, 'never');
    v_prefix := 'ORD-';
    v_num := 1;
  else
    update public.order_number_settings
      set current_num = v_num + 1, updated_at = now()
      where restaurant_id = p_restaurant_id;
  end if;
  v_ordnum := coalesce(v_prefix, 'ORD-') || lpad(v_num::text, 3, '0');
  update public.orders set order_num = v_ordnum where id = p_order_id;
  return v_ordnum;
end $function$;

-- Daily expiry sweep: only restaurants whose plan includes inventory.
CREATE OR REPLACE FUNCTION public.check_inventory_expiry(p_warn_days integer DEFAULT 3)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
begin
  -- Expired items
  insert into public.inventory_notifications (restaurant_id, inventory_item_id, type, severity, message, metadata)
  select
    i.restaurant_id, i.id, 'expired', 'critical',
    i.name || ' expired on ' || to_char(i.expiry_date, 'YYYY-MM-DD'),
    jsonb_build_object('expiry_date', i.expiry_date, 'batch_number', i.batch_number)
  from public.inventory_items i
  where i.active
    and exists (select 1 from public.restaurants r where r.id = i.restaurant_id
                  and coalesce(r.settings->'modules'->'inventory', 'true'::jsonb) = 'true'::jsonb)
    and i.expiry_date is not null
    and i.expiry_date < current_date
    and not exists (
      select 1 from public.inventory_notifications n
      where n.inventory_item_id = i.id and n.type = 'expired'
        and n.created_at > now() - interval '1 day'
    );

  -- Expiring soon
  insert into public.inventory_notifications (restaurant_id, inventory_item_id, type, severity, message, metadata)
  select
    i.restaurant_id, i.id, 'expiring_soon', 'warning',
    i.name || ' expires on ' || to_char(i.expiry_date, 'YYYY-MM-DD'),
    jsonb_build_object('expiry_date', i.expiry_date, 'batch_number', i.batch_number)
  from public.inventory_items i
  where i.active
    and exists (select 1 from public.restaurants r where r.id = i.restaurant_id
                  and coalesce(r.settings->'modules'->'inventory', 'true'::jsonb) = 'true'::jsonb)
    and i.expiry_date is not null
    and i.expiry_date >= current_date
    and i.expiry_date <= current_date + p_warn_days
    and not exists (
      select 1 from public.inventory_notifications n
      where n.inventory_item_id = i.id and n.type = 'expiring_soon'
        and n.created_at > now() - interval '1 day'
    );
end;
$function$;
