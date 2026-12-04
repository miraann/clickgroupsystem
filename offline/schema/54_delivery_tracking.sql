-- ============================================================
-- Delivery order status for guests: lookup by order id only
-- (same as supabase/migrations/20261204_01 + 20261204_02).
-- ============================================================
CREATE OR REPLACE FUNCTION public.guest_track_delivery_orders(p_restaurant_id uuid, p_phone text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(row_to_json(t) order by t.created_at desc), '[]'::jsonb)
  from (
    select
      d.id, d.order_id, null::text as customer_name, null::text as address_text, d.delivery_fee,
      d.status, d.created_at,
      o.order_num as order_number, o.status as order_status, o.total,
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'item_name', oi.item_name, 'qty', oi.qty, 'item_price', oi.item_price
        ))
        from public.order_items oi where oi.order_id = d.order_id
      ), '[]'::jsonb) as items
    from public.delivery_orders d
    left join public.orders o on o.id = d.order_id
    where d.restaurant_id = p_restaurant_id
      and d.customer_phone = p_phone
      and d.created_at > now() - interval '24 hours'
    order by d.created_at desc
    limit 10
  ) t
$function$
;


CREATE OR REPLACE FUNCTION public.guest_track_delivery_orders_by_ids(p_restaurant_id uuid, p_order_ids uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(row_to_json(t) order by t.created_at desc), '[]'::jsonb)
  from (
    select
      d.id, d.order_id, d.delivery_fee, d.status, d.created_at,
      o.order_num as order_number, o.status as order_status, o.total,
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'item_name', oi.item_name, 'qty', oi.qty, 'item_price', oi.item_price
        ))
        from public.order_items oi where oi.order_id = d.order_id
      ), '[]'::jsonb) as items
    from public.delivery_orders d
    left join public.orders o on o.id = d.order_id
    where d.restaurant_id = p_restaurant_id
      and d.order_id = any (p_order_ids[1:20])
      and d.created_at > now() - interval '24 hours'
    order by d.created_at desc
    limit 20
  ) t
$function$;

revoke all on function public.guest_track_delivery_orders_by_ids(uuid, uuid[]) from public;
grant execute on function public.guest_track_delivery_orders_by_ids(uuid, uuid[]) to anon, authenticated;

revoke execute on function public.guest_track_delivery_orders(uuid, text) from public, anon, authenticated;
