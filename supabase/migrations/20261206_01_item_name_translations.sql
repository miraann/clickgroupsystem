-- ============================================================
-- Optional English and Arabic names for menu items.
-- `name` stays the main name (used on kitchen tickets, receipts and
-- whenever a translation is empty).
-- ============================================================
alter table public.menu_items add column if not exists name_en text;
alter table public.menu_items add column if not exists name_ar text;
