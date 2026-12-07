-- ============================================================
-- Optional English and Arabic names for modifier groups and options
-- (same as supabase/migrations/20261207_01).
-- ============================================================
alter table public.menu_modifiers add column if not exists name_en text;
alter table public.menu_modifiers add column if not exists name_ar text;
alter table public.modifier_options add column if not exists name_en text;
alter table public.modifier_options add column if not exists name_ar text;
