-- ============================================================
-- 20261205_12 — pay-later, coupons and print counter kept by the server
-- ============================================================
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
