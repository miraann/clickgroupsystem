-- ============================================================
-- 20261126_01 — restaurant_public grants
-- ------------------------------------------------------------
-- The public menu pages only read this view.
-- ============================================================
revoke all on public.restaurant_public from anon, authenticated;
grant select on public.restaurant_public to anon, authenticated;
