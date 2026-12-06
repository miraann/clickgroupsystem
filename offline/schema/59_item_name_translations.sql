-- ============================================================
-- Optional English and Arabic names for menu items
-- (same as supabase/migrations/20261206_01).
-- ============================================================
alter table public.menu_items add column if not exists name_en text;
alter table public.menu_items add column if not exists name_ar text;
