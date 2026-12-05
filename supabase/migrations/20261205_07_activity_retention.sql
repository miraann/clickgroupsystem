-- ============================================================
-- 20261205_07 — activity history retention
-- ============================================================
-- Activity history is kept for 400 days (per restaurant, using its index).
CREATE OR REPLACE FUNCTION public.purge_old_audit_logs()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  delete from public.audit_logs
   where restaurant_id = new.restaurant_id
     and created_at < now() - interval '400 days';
  return new;
end $function$;
revoke all on function public.purge_old_audit_logs() from public, anon, authenticated;
