-- ============================================================
-- Delivery order: tidy customer text fields
-- (same as supabase/migrations/20261126_04).
-- ============================================================
CREATE OR REPLACE FUNCTION public.guest_place_delivery_order(p_restaurant_id uuid, p_items jsonb, p_customer jsonb, p_coupon_code text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  s          jsonb;
  v_rows     jsonb;
  v_sub      numeric;
  v_free     numeric;
  v_fee      numeric;
  v_min      numeric;
  v_disc     numeric := 0;
  v_coupon   public.discount_codes;
  v_order_id uuid := gen_random_uuid();
  v_num      text;
  v_total    numeric;
  v_name     text := left(btrim(translate(coalesce(p_customer->>'name', ''), '<>', '')), 100);
  v_phone    text := left(btrim(translate(coalesce(p_customer->>'phone', ''), '<>', '')), 30);
  v_addr     text := nullif(left(btrim(translate(coalesce(p_customer->>'address', ''), '<>', '')), 500), '');
  v_selfie   text := nullif(btrim(coalesce(p_customer->>'selfie_url', '')), '');
  v_lat      numeric := public.guest_num(p_customer->'lat');
  v_lng      numeric := public.guest_num(p_customer->'lng');
begin
  select coalesce(r.settings, '{}'::jsonb) into s
    from public.restaurants r
   where r.id = p_restaurant_id and r.status = 'active';
  if not found then
    raise exception 'guest_place_delivery_order: restaurant not found' using errcode = '22023';
  end if;
  if s->'delivery_enabled' is distinct from 'true'::jsonb then
    raise exception 'guest_place_delivery_order: delivery is off' using errcode = '22023';
  end if;

  if v_name = '' or length(v_phone) < 5 then
    raise exception 'guest_place_delivery_order: name and phone are required' using errcode = '22023';
  end if;
  if v_lat is null or v_lng is null or v_lat not between -90 and 90 or v_lng not between -180 and 180 then
    raise exception 'guest_place_delivery_order: location is required' using errcode = '22023';
  end if;
  if v_selfie is not null and (length(v_selfie) > 2000 or v_selfie !~ '^https://') then
    raise exception 'guest_place_delivery_order: bad selfie url' using errcode = '22023';
  end if;

  -- Flood guard: one phone can't stack up pending orders.
  if (select count(*) from public.delivery_orders d
      where d.restaurant_id = p_restaurant_id and d.customer_phone = v_phone
        and d.status = 'pending' and d.created_at > now() - interval '10 minutes') >= 5 then
    raise exception 'guest_place_delivery_order: too many pending orders' using errcode = '22023';
  end if;

  v_rows := public.guest_price_items(p_restaurant_id, p_items, 'delivery', ', ');
  select coalesce(sum((x->>'item_price')::numeric * (x->>'qty')::int), 0)
    into v_sub from jsonb_array_elements(v_rows) x;

  -- Same rules as the delivery page: flat fee, free above a threshold.
  v_free := public.guest_num(s->'free_delivery_above');
  v_fee  := case when v_free is not null and v_sub >= v_free then 0
                 else coalesce(public.guest_num(s->'default_delivery_fee'), 0) end;
  v_min  := coalesce(public.guest_num(s->'min_order_amount'), 0);
  if v_min > 0 and v_sub < v_min then
    raise exception 'guest_place_delivery_order: below the minimum order' using errcode = '22023';
  end if;

  if nullif(btrim(coalesce(p_coupon_code, '')), '') is not null then
    select * into v_coupon
      from public.discount_codes d
     where d.restaurant_id = p_restaurant_id
       and d.active
       and lower(d.code) = lower(btrim(p_coupon_code))
     limit 1
     for update;
    if not found
       or (v_coupon.expires_at is not null and v_coupon.expires_at < now())
       or (v_coupon.max_uses is not null and coalesce(v_coupon.used_count, 0) >= v_coupon.max_uses)
       or (coalesce(v_coupon.min_order_amount, 0) > 0 and v_sub < v_coupon.min_order_amount) then
      raise exception 'guest_place_delivery_order: coupon not valid' using errcode = '22023';
    end if;
    v_disc := greatest(0, case when v_coupon.discount_type = 'percentage'
                               then least(v_sub * v_coupon.discount_value / 100, v_sub)
                               else least(v_coupon.discount_value, v_sub) end);
    update public.discount_codes set used_count = coalesce(used_count, 0) + 1 where id = v_coupon.id;
  end if;

  v_total := v_sub + v_fee - v_disc;

  insert into public.orders (id, restaurant_id, table_number, status, source, total)
  values (v_order_id, p_restaurant_id, 0, 'active', 'delivery', v_total);

  v_num := public.guest_assign_order_number(p_restaurant_id, v_order_id);

  insert into public.order_items (order_id, menu_item_id, item_name, item_price, qty, status, note, station_id)
  select v_order_id, (x->>'menu_item_id')::uuid, x->>'item_name', (x->>'item_price')::numeric,
         (x->>'qty')::int, 'pending', nullif(x->>'note', ''), null
    from jsonb_array_elements(v_rows) x;

  insert into public.delivery_orders
    (order_id, restaurant_id, customer_name, customer_phone, latitude, longitude,
     address_text, delivery_fee, status, selfie_url)
  values
    (v_order_id, p_restaurant_id, v_name, v_phone, v_lat, v_lng,
     v_addr, v_fee, 'pending', v_selfie);

  insert into public.audit_logs (restaurant_id, staff_name, staff_role, action, entity_id, metadata)
  values (
    p_restaurant_id, 'Customer', 'customer', 'delivery_order', v_order_id::text,
    jsonb_build_object(
      'customer',    v_name,
      'phone',       v_phone,
      'items_count', jsonb_array_length(v_rows),
      'items',       (select string_agg((x->>'qty') || '× ' || (x->>'item_name'), ', ')
                      from (select x from jsonb_array_elements(v_rows) x limit 3) first3),
      'address',     v_addr
    )
  );

  return jsonb_build_object(
    'order_id',     v_order_id,
    'order_num',    v_num,
    'subtotal',     v_sub,
    'delivery_fee', v_fee,
    'discount',     v_disc,
    'total',        v_total
  );
end $function$

;
