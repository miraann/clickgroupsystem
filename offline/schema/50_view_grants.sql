-- ============================================================
-- restaurant_public grants (same as supabase/migrations/20261126_01).
-- The public menu pages only read this view.
-- ============================================================
revoke all on public.restaurant_public from anon, authenticated;
grant select on public.restaurant_public to anon, authenticated;
