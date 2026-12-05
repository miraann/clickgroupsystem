-- ============================================================
-- 20261205_06 — invoices written by the payment functions only
-- ============================================================
-- Invoices are written by the payment functions only.
revoke insert, update, delete, truncate on public.invoices from anon, authenticated;
