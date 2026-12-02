-- ============================================================
-- 20261126_05 — printer names for USB / Bluetooth printers
-- ------------------------------------------------------------
-- Names of locally attached printers are limited to a plain character set.
-- Network (ip) printers are not affected.
-- ============================================================
alter table public.printers add constraint printers_name_safe
  check (connection_type = 'ip' or name ~ '^[A-Za-z0-9 _.#()/-]{1,64}$') not valid;
