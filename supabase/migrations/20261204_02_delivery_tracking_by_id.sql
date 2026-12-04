-- ============================================================
-- 20261204_02 — delivery order status: lookup by order id only
-- ============================================================
revoke execute on function public.guest_track_delivery_orders(uuid, text) from public, anon, authenticated;
