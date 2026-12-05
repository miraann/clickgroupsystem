-- ============================================================
-- 20261205_04 — sign-in email changed from the seller panel only
-- ============================================================
-- The sign-in email is changed from the seller panel only.
revoke update (email) on public.restaurants from authenticated;
