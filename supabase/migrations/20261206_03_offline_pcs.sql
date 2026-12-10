-- ============================================================
-- Offline edition: one row per offline PC (its Install ID), for the seller
-- panel's list of PCs, check-ins, renewals and moving a licence to a new PC.
--
-- offline_pcs        a PC the seller issued a code for, or that checked in.
--                    license_code is the code that PC should have: a renewal
--                    made in the seller panel reaches the PC with its next
--                    check-in. revoked_at: the licence was moved to another PC.
-- offline_pc_events  what happened to a PC's licence (issued, moved, …).
-- offline_licenses   gains install_id: the PC each code was made for.
--
-- Only used by service-role API routes (/api/seller/offline-*,
-- /api/offline-cloud/*): RLS on, no policies, no client key can read them.
-- Additive: safe to run before or after the app deploy.
-- ============================================================

begin;

create table if not exists public.offline_pcs (
  install_id      text primary key,          -- XXXX-XXXX-XXXX-XXXX
  restaurant_id   uuid not null,             -- no FK: a restaurant made on a PC may not exist online
  restaurant_name text,
  public_key      text,                      -- the PC's own key (base64 SPKI), from its first check-in
  app_version     text,
  license_until   date,
  license_code    text,
  last_seen_at    timestamptz,
  last_check_in   bigint,                    -- the PC's stamp of its last check-in (each must be newer)
  last_sale_at    timestamptz,
  last_backup_at  timestamptz,
  invoice_count   integer,
  order_count     integer,
  revoked_at      timestamptz,
  moved_to        text,
  note            text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists offline_pcs_restaurant_idx on public.offline_pcs (restaurant_id);
alter table public.offline_pcs enable row level security;

create table if not exists public.offline_pc_events (
  id            bigint generated always as identity primary key,
  install_id    text not null,
  restaurant_id uuid,
  action        text not null,
  detail        jsonb,
  at            timestamptz not null default now()
);
create index if not exists offline_pc_events_install_idx on public.offline_pc_events (install_id, at desc);
alter table public.offline_pc_events enable row level security;

alter table public.offline_licenses add column if not exists install_id text;
create index if not exists offline_licenses_install_idx on public.offline_licenses (install_id);

revoke all on public.offline_pcs, public.offline_pc_events from anon, authenticated;

commit;
