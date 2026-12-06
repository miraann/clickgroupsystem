-- ============================================================
-- Optional English and Arabic names for menu categories.
-- `name` stays the main name (used whenever a translation is empty).
-- ============================================================
alter table public.menu_categories add column if not exists name_en text;
alter table public.menu_categories add column if not exists name_ar text;
