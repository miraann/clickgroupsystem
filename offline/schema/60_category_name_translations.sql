-- ============================================================
-- Optional English and Arabic names for menu categories
-- (same as supabase/migrations/20261206_02).
-- ============================================================
alter table public.menu_categories add column if not exists name_en text;
alter table public.menu_categories add column if not exists name_ar text;
