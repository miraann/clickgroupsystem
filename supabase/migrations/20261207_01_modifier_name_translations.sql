-- ============================================================
-- Optional English and Arabic names for modifier groups and their
-- options. `name` stays the main name (copied into order lines, so
-- kitchen tickets and receipts keep it, and used whenever a
-- translation is empty).
-- ============================================================
alter table public.menu_modifiers add column if not exists name_en text;
alter table public.menu_modifiers add column if not exists name_ar text;
alter table public.modifier_options add column if not exists name_en text;
alter table public.modifier_options add column if not exists name_ar text;
