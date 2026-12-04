-- ============================================================
-- 20261204_05 — guest requests go through the functions above only
-- ============================================================
drop policy if exists public_insert_waiter_calls on public.waiter_calls;
drop policy if exists public_insert_customer_feedback on public.customer_feedback;
revoke execute on function public.guest_validate_discount_code(uuid, text) from public, anon, authenticated;
