-- ============================================================
-- 20261205_11 — pay-later amounts, bill print counter
-- ============================================================
-- Pay-later amounts stay consistent.
alter table public.pay_later drop constraint if exists pay_later_amounts_ok;
alter table public.pay_later add constraint pay_later_amounts_ok
  check (original_amount >= 0 and paid_amount >= 0 and paid_amount <= original_amount) not valid;
alter table public.pay_later validate constraint pay_later_amounts_ok;
alter table public.pay_later_payments drop constraint if exists pay_later_payments_amount_ok;
alter table public.pay_later_payments add constraint pay_later_payments_amount_ok check (amount > 0) not valid;
alter table public.pay_later_payments validate constraint pay_later_payments_amount_ok;

-- Bill print counter: only ever goes up, one entry per print (server only).
CREATE OR REPLACE FUNCTION public.pos_count_print(p_restaurant_id uuid, p_order_id uuid, p_by text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r record;
begin
  update public.orders
     set print_count     = coalesce(print_count, 0) + 1,
         last_printed_at = now(),
         print_log       = (
           select coalesce(jsonb_agg(x order by n), '[]'::jsonb)
             from (select x, n
                     from jsonb_array_elements(
                            coalesce(print_log, '[]'::jsonb)
                            || jsonb_build_array(jsonb_build_object('at', now(), 'by', left(p_by, 100))))
                          with ordinality as t(x, n)
                    order by n desc limit 100) last100)
   where id = p_order_id and restaurant_id = p_restaurant_id
   returning print_count, print_log, table_number into r;
  if not found then
    raise exception 'print: order not found' using errcode = '22023';
  end if;
  return jsonb_build_object('print_count', r.print_count, 'print_log', r.print_log, 'table', r.table_number::text);
end $function$;

-- Record a payment against a pay-later debt (server only).
CREATE OR REPLACE FUNCTION public.pos_pay_later_pay(p_restaurant_id uuid, p_id uuid, p_amount numeric, p_method text, p_note text, p_by text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r      record;
  v_paid numeric;
  v_pay  uuid;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'pay later: enter a valid amount' using errcode = '22023';
  end if;
  select * into r from public.pay_later where id = p_id and restaurant_id = p_restaurant_id for update;
  if not found then
    raise exception 'pay later: record not found' using errcode = '22023';
  end if;
  if p_amount > r.original_amount - r.paid_amount + 0.001 then
    raise exception 'pay later: amount is more than the balance' using errcode = '22023';
  end if;

  v_paid := least(r.original_amount, r.paid_amount + p_amount);
  insert into public.pay_later_payments (pay_later_id, amount, payment_method, note, created_by)
  values (p_id, p_amount, left(p_method, 60), nullif(left(btrim(coalesce(p_note, '')), 500), ''), left(p_by, 100))
  returning id into v_pay;
  update public.pay_later
     set paid_amount = v_paid,
         status      = case when v_paid >= original_amount - 0.001 then 'paid' else 'partial' end,
         updated_at  = now()
   where id = p_id
   returning * into r;

  return jsonb_build_object('record', to_jsonb(r), 'payment_id', v_pay);
end $function$;

revoke all on function public.pos_count_print(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.pos_pay_later_pay(uuid, uuid, numeric, text, text, text) from public, anon, authenticated;
grant execute on function public.pos_count_print(uuid, uuid, text) to service_role;
grant execute on function public.pos_pay_later_pay(uuid, uuid, numeric, text, text, text) to service_role;
