-- ============================================================
-- Pay-later amounts, bill print counter; pay-later, coupons and print counter kept by the server
-- (same as supabase/migrations/20261205_11 + 20261205_12).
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

-- Orders: the bill print counter is kept by the server as well.
CREATE OR REPLACE FUNCTION public.guard_orders_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.status          := 'active';
    new.total           := 0;
    new.amount_paid     := 0;
    new.change_amount   := 0;
    new.paid_at         := null;
    new.payment_method  := null;
    new.print_count     := 0;
    new.print_log       := '[]'::jsonb;
    new.last_printed_at := null;
    if coalesce(new.source, 'staff') not in ('staff', 'takeout') then
      new.source := 'staff';
    end if;
    return new;
  end if;

  new.id             := old.id;
  new.restaurant_id  := old.restaurant_id;
  new.total          := old.total;
  new.amount_paid    := old.amount_paid;
  new.change_amount  := old.change_amount;
  new.paid_at        := old.paid_at;
  new.payment_method := old.payment_method;
  new.source         := old.source;
  new.created_at     := old.created_at;
  new.print_count     := old.print_count;
  new.print_log       := old.print_log;
  new.last_printed_at := old.last_printed_at;

  if old.status <> 'active' then
    if (new.status, new.table_number, new.guests, new.note, new.order_num, new.customer_name, new.customer_phone)
       is distinct from
       (old.status, old.table_number, old.guests, old.note, old.order_num, old.customer_name, old.customer_phone) then
      raise exception 'This order is closed.' using errcode = '42501';
    end if;
    return new;
  end if;

  if new.status is distinct from old.status then
    if new.status not in ('closed', 'cancelled') then
      raise exception 'Use the payment screen for this.' using errcode = '42501';
    end if;
    if exists (select 1 from public.order_items where order_id = old.id and status <> 'void') then
      raise exception 'This order still has items.' using errcode = '42501';
    end if;
  end if;
  return new;
end $function$;

-- Pay-later debts and coupons are changed by the server only.
revoke insert, update, delete, truncate on public.pay_later from anon, authenticated;
revoke insert, update, delete, truncate on public.pay_later_payments from anon, authenticated;
revoke insert, update, delete, truncate on public.discount_codes from anon, authenticated;
