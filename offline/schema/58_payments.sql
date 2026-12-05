-- ============================================================
-- Table and delivery payments in one transaction, invoice numbers
-- (same as supabase/migrations/20261205_05 + 20261205_06).
-- ============================================================
-- New invoices get a number that is unique per restaurant.
create unique index if not exists invoices_restaurant_num_key
  on public.invoices (restaurant_id, invoice_num)
  where created_at >= '2026-12-05 00:00:00+00';

-- Next free invoice number for a restaurant. Caller holds the counter row lock.
CREATE OR REPLACE FUNCTION public.pos_next_invoice_num(p_restaurant_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  c record;
  v_num integer;
begin
  insert into public.invoice_number_settings (restaurant_id, prefix, start_num, current_num, reset_period)
  values (p_restaurant_id, 'INV-', 1001, 1001, 'never')
  on conflict (restaurant_id) do nothing;

  select coalesce(prefix, 'INV-') as prefix, coalesce(current_num, start_num, 1001) as num
    into c
    from public.invoice_number_settings
   where restaurant_id = p_restaurant_id
   for update;

  v_num := c.num;
  while exists (select 1 from public.invoices
                 where restaurant_id = p_restaurant_id and invoice_num = c.prefix || v_num) loop
    v_num := v_num + 1;
  end loop;

  update public.invoice_number_settings
     set current_num = v_num + 1, updated_at = now()
   where restaurant_id = p_restaurant_id;
  return c.prefix || v_num;
end $function$;
revoke all on function public.pos_next_invoice_num(uuid) from public, anon, authenticated;
grant execute on function public.pos_next_invoice_num(uuid) to service_role;

-- Table payment: one transaction for totals, invoice number, order and invoice.
CREATE OR REPLACE FUNCTION public.pos_finalize_payment(
  p_restaurant_id     uuid,
  p_order_id          uuid,
  p_discount_id       uuid,
  p_surcharge_id      uuid,
  p_tip               numeric,
  p_payment_method_id uuid,
  p_amount_paid       numeric,
  p_note              text,
  p_customer_id       uuid,
  p_customer_name     text,
  p_customer_phone    text,
  p_table_num         text,
  p_guests            integer,
  p_cashier           text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  o        record;
  d        record;
  s        record;
  inv      record;
  v_sub    numeric;
  v_items  jsonb;
  v_disc   numeric := 0;
  v_sur    numeric := 0;
  v_tip    numeric := greatest(0, coalesce(p_tip, 0));
  v_total  numeric;
  v_paid   numeric;
  v_change numeric;
  v_method text;
  v_inv    text;
  v_cust   uuid;
begin
  select id, status, order_num into o
    from public.orders
   where id = p_order_id and restaurant_id = p_restaurant_id
   for update;
  if not found then
    raise exception 'payment: order not found' using errcode = '22023';
  end if;

  -- Paid already (second device, double tap): hand back that invoice.
  if o.status <> 'active' then
    select * into inv from public.invoices
     where restaurant_id = p_restaurant_id and order_id = p_order_id
     order by created_at desc limit 1;
    if not found then
      raise exception 'payment: order is not open' using errcode = '22023';
    end if;
    return jsonb_build_object(
      'ok', true, 'already', true,
      'invoiceNum', inv.invoice_num, 'orderNum', inv.order_num,
      'subtotal', inv.subtotal, 'discountAmount', inv.discount, 'surchargeAmount', 0,
      'tipAmount', coalesce(inv.tip_amount, 0), 'finalTotal', inv.total,
      'amountPaid', inv.amount_paid, 'changeAmount', inv.change_amount,
      'paymentMethodName', inv.payment_method, 'cashier', inv.cashier);
  end if;

  select coalesce(sum(i.item_price * i.qty), 0),
         jsonb_agg(jsonb_build_object('name', coalesce(i.item_name, ''), 'price', i.item_price, 'qty', i.qty)
                   order by i.created_at)
    into v_sub, v_items
    from public.order_items i
   where i.order_id = p_order_id and i.status <> 'void';
  if v_items is null then
    raise exception 'payment: no items on this order' using errcode = '22023';
  end if;

  if p_discount_id is not null then
    select type, value, min_order into d from public.discounts
     where id = p_discount_id and restaurant_id = p_restaurant_id and active;
    if not found then
      raise exception 'payment: discount not found or inactive' using errcode = '22023';
    end if;
    if v_sub < coalesce(d.min_order, 0) then
      raise exception 'payment: order total below discount minimum' using errcode = '22023';
    end if;
    v_disc := case when d.type = 'percentage'
                   then round(v_sub * least(greatest(coalesce(d.value, 0), 0), 100) / 100, 2)
                   else least(greatest(coalesce(d.value, 0), 0), v_sub) end;
  end if;

  if p_surcharge_id is not null then
    select type, value into s from public.surcharges
     where id = p_surcharge_id and restaurant_id = p_restaurant_id and active;
    if not found then
      raise exception 'payment: surcharge not found or inactive' using errcode = '22023';
    end if;
    v_sur := case when s.type = 'percentage'
                  then round(v_sub * greatest(coalesce(s.value, 0), 0) / 100, 2)
                  else greatest(coalesce(s.value, 0), 0) end;
  end if;

  if v_tip > v_sub then
    raise exception 'payment: tip larger than the bill' using errcode = '22023';
  end if;

  select name into v_method from public.payment_methods
   where id = p_payment_method_id and restaurant_id = p_restaurant_id and active;
  if not found then
    raise exception 'payment: payment method not found or inactive' using errcode = '22023';
  end if;

  v_total  := greatest(0, v_sub - v_disc + v_sur + v_tip);
  v_paid   := case when coalesce(p_amount_paid, 0) > 0 then p_amount_paid else v_total end;
  v_change := greatest(0, v_paid - v_total);
  select id into v_cust from public.customers where id = p_customer_id and restaurant_id = p_restaurant_id;

  v_inv := public.pos_next_invoice_num(p_restaurant_id);

  update public.orders
     set status = 'paid', total = v_total, payment_method = v_method,
         amount_paid = v_paid, change_amount = v_change,
         note = left(p_note, 500), paid_at = now(), updated_at = now()
   where id = p_order_id;

  insert into public.invoices
    (restaurant_id, order_id, invoice_num, order_num, table_num, guests, cashier, payment_method,
     items, subtotal, discount, tip_amount, total, amount_paid, change_amount,
     customer_id, customer_name, customer_phone)
  values
    (p_restaurant_id, p_order_id, v_inv, coalesce(o.order_num, ''), left(p_table_num, 30),
     greatest(0, least(coalesce(p_guests, 0), 999)), left(p_cashier, 80), v_method,
     v_items, v_sub, v_disc, v_tip, v_total, v_paid, v_change,
     v_cust, left(p_customer_name, 120), left(p_customer_phone, 40));

  if p_table_num ~ '^[0-9]{1,6}$' then
    update public.tables set status = 'dirty', updated_at = now()
     where restaurant_id = p_restaurant_id and seq = p_table_num::integer;
  end if;

  -- Stock deduction must never undo a payment.
  begin
    perform public.fn_deduct_inventory_for_order(p_order_id, p_restaurant_id);
  exception when others then
    raise warning 'inventory deduction failed for order %: %', p_order_id, sqlerrm;
  end;

  return jsonb_build_object(
    'ok', true, 'already', false,
    'invoiceNum', v_inv, 'orderNum', coalesce(o.order_num, ''),
    'subtotal', v_sub, 'discountAmount', v_disc, 'surchargeAmount', v_sur,
    'tipAmount', v_tip, 'finalTotal', v_total,
    'amountPaid', v_paid, 'changeAmount', v_change,
    'paymentMethodName', v_method, 'cashier', left(p_cashier, 80));
end $function$;
revoke all on function public.pos_finalize_payment(uuid, uuid, uuid, uuid, numeric, uuid, numeric, text, uuid, text, text, text, integer, text) from public, anon, authenticated;
grant execute on function public.pos_finalize_payment(uuid, uuid, uuid, uuid, numeric, uuid, numeric, text, uuid, text, text, text, integer, text) to service_role;

-- Delivery payment ("Paid" on the delivery screen): same, from the stored order.
CREATE OR REPLACE FUNCTION public.pos_finalize_delivery(p_restaurant_id uuid, p_order_id uuid, p_cashier text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  o       record;
  inv     public.invoices;
  v_fee   numeric;
  v_sub   numeric;
  v_items jsonb;
  v_inv   text;
begin
  select id, status, order_num, total, source into o
    from public.orders
   where id = p_order_id and restaurant_id = p_restaurant_id
   for update;
  if not found or o.source <> 'delivery' then
    raise exception 'delivery payment: order not found' using errcode = '22023';
  end if;

  select * into inv from public.invoices
   where restaurant_id = p_restaurant_id
     and (order_id = p_order_id or (order_id is null and o.order_num is not null and order_num = o.order_num))
   order by created_at desc limit 1;
  if found then
    if o.status <> 'paid' then
      update public.orders set status = 'paid', updated_at = now() where id = p_order_id;
    end if;
    return to_jsonb(inv) || jsonb_build_object('already', true);
  end if;
  if o.status <> 'active' then
    raise exception 'delivery payment: order is not open' using errcode = '22023';
  end if;

  select coalesce(max(d.delivery_fee), 0) into v_fee
    from public.delivery_orders d where d.order_id = p_order_id;

  select coalesce(sum(i.item_price * i.qty), 0),
         jsonb_agg(jsonb_build_object('name', coalesce(i.item_name, ''), 'price', i.item_price, 'qty', i.qty)
                   order by i.created_at)
    into v_sub, v_items
    from public.order_items i
   where i.order_id = p_order_id and i.status <> 'void';
  if v_items is null then
    raise exception 'delivery payment: no items on this order' using errcode = '22023';
  end if;
  if v_fee > 0 then
    v_items := v_items || jsonb_build_array(jsonb_build_object('name', 'Delivery Fee', 'price', v_fee, 'qty', 1, 'isDeliveryFee', true));
  end if;

  v_inv := public.pos_next_invoice_num(p_restaurant_id);

  insert into public.invoices
    (restaurant_id, order_id, invoice_num, order_num, table_num, guests, cashier, payment_method,
     items, subtotal, discount, total, amount_paid, change_amount, customer_name, customer_phone)
  select p_restaurant_id, p_order_id, v_inv, o.order_num, 'Delivery', 0, left(p_cashier, 80), 'Delivery',
         v_items, v_sub, greatest(0, v_sub + v_fee - coalesce(o.total, 0)), coalesce(o.total, 0), coalesce(o.total, 0), 0,
         d.customer_name, d.customer_phone
    from (select max(customer_name) customer_name, max(customer_phone) customer_phone
            from public.delivery_orders where order_id = p_order_id) d
  returning * into inv;

  update public.orders set status = 'paid', paid_at = now(), updated_at = now() where id = p_order_id;
  return to_jsonb(inv) || jsonb_build_object('already', false);
end $function$;
revoke all on function public.pos_finalize_delivery(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.pos_finalize_delivery(uuid, uuid, text) to service_role;

-- Invoices are written by the payment functions only.
revoke insert, update, delete, truncate on public.invoices from anon, authenticated;
