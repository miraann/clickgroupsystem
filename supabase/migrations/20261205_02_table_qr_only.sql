-- ============================================================
-- 20261205_02 — guests reach tables through the QR code only
-- ============================================================
drop policy if exists public_read_tables on public.tables;
drop policy if exists public_read_table_groups on public.table_groups;
revoke execute on function public.pos_send_to_kitchen(uuid, integer, integer, jsonb, text, text) from public, anon;
revoke execute on function public.guest_call_waiter(uuid) from public, anon, authenticated;
