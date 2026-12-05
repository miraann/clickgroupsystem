-- ============================================================
-- Plan modules kept by the seller panel, one restaurant per email
-- (same as supabase/migrations/20261205_03 + 20261205_04).
-- ============================================================
-- Plan modules are set by the seller panel only. Restaurant sessions keep
-- whatever modules the row already has, whatever they send.
CREATE OR REPLACE FUNCTION public.keep_restaurant_plan_settings()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if current_user in ('authenticated', 'anon') then
    if coalesce(old.settings, '{}'::jsonb) ? 'modules' then
      new.settings := jsonb_set(coalesce(new.settings, '{}'::jsonb), '{modules}', old.settings->'modules');
    else
      new.settings := coalesce(new.settings, '{}'::jsonb) - 'modules';
    end if;
  end if;
  return new;
end $function$;

drop trigger if exists keep_plan_settings on public.restaurants;
create trigger keep_plan_settings
  before update of settings on public.restaurants
  for each row execute function public.keep_restaurant_plan_settings();

-- One restaurant per sign-in email.
create unique index if not exists restaurants_email_lower_key on public.restaurants (lower(email));

-- The sign-in email is changed from the seller panel only.
revoke update (email) on public.restaurants from authenticated;
