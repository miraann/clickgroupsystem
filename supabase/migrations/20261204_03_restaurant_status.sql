-- ============================================================
-- 20261204_03 — restaurant status: active / trial only
-- (cloud only; the offline edition is governed by its licence)
-- ============================================================
-- Only active / trial restaurants are reachable through tenant RLS.
CREATE OR REPLACE FUNCTION public.user_restaurant_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select ru.restaurant_id
    from public.restaurant_users ru
    join public.restaurants r on r.id = ru.restaurant_id
   where ru.user_id = auth.uid() and r.status in ('active', 'trial')
  union
  select id from public.restaurants
   where owner_id = auth.uid() and status in ('active', 'trial')
$function$;

-- Guest ordering (QR table + delivery) only for active / trial restaurants.
CREATE OR REPLACE FUNCTION public.guest_price_items(p_restaurant_id uuid, p_items jsonb, p_channel text, p_note_sep text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare
  e           jsonb;
  m           record;
  v_opts      uuid[];
  v_opt_n     int;
  v_opt_price numeric;
  v_opt_names text;
  v_qty       int;
  v_note      text;
  v_station   uuid;
  v_out       jsonb := '[]'::jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'guest order: no items' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 50 then
    raise exception 'guest order: too many items' using errcode = '22023';
  end if;
  if not exists (select 1 from public.restaurants r
                 where r.id = p_restaurant_id and r.status in ('active', 'trial')) then
    raise exception 'guest order: restaurant not available' using errcode = '22023';
  end if;

  for e in select value from jsonb_array_elements(p_items) loop
    select mi.id, mi.name, coalesce(mi.price, 0) as price, mi.delivery_price
      into m
      from public.menu_items mi
     where mi.id = (e->>'menu_item_id')::uuid
       and mi.restaurant_id = p_restaurant_id
       and coalesce(mi.available, true)
       and case p_channel
             when 'delivery' then coalesce(mi.available_delivery, true)
             else                 coalesce(mi.available_guest, true)
           end;
    if not found then
      raise exception 'guest order: item not available' using errcode = '22023';
    end if;

    v_qty := case when (e->>'qty') ~ '^[0-9]{1,3}$' then (e->>'qty')::int end;
    if v_qty is null or v_qty < 1 or v_qty > 99 then
      raise exception 'guest order: bad quantity' using errcode = '22023';
    end if;

    v_opts := array(
      select distinct x::uuid
      from jsonb_array_elements_text(
        case when jsonb_typeof(e->'option_ids') = 'array' then e->'option_ids' else '[]'::jsonb end
      ) x
    );

    select count(*), coalesce(sum(o.price), 0),
           string_agg(o.name, p_note_sep order by mm.sort_order nulls last, o.sort_order nulls last)
      into v_opt_n, v_opt_price, v_opt_names
      from public.modifier_options o
      join public.menu_modifiers mm on mm.id = o.modifier_id and mm.restaurant_id = p_restaurant_id
     where o.id = any(v_opts)
       and exists (select 1 from public.menu_item_modifiers l
                   where l.item_id = m.id and l.modifier_id = o.modifier_id);
    if v_opt_n <> coalesce(array_length(v_opts, 1), 0) then
      raise exception 'guest order: option not available for this item' using errcode = '22023';
    end if;

    -- Each modifier group on this item: required / min_select / max_select.
    if exists (
      select 1
        from public.menu_item_modifiers l
        join public.menu_modifiers g on g.id = l.modifier_id and g.restaurant_id = p_restaurant_id
        cross join lateral (
          select count(*)                             as n_all,
                 count(*) filter (where o.id = any(v_opts)) as n_sel
            from public.modifier_options o where o.modifier_id = g.id
        ) c
       where l.item_id = m.id
         and c.n_all > 0
         and c.n_sel < least(c.n_all, greatest(coalesce(g.min_select, 0),
                                               case when coalesce(g.required, false) then 1 else 0 end))
    ) then
      raise exception 'guest order: required option missing' using errcode = '22023';
    end if;
    if exists (
      select 1
        from public.menu_item_modifiers l
        join public.menu_modifiers g on g.id = l.modifier_id and g.restaurant_id = p_restaurant_id
       where l.item_id = m.id
         and coalesce(g.max_select, 0) > 0
         and (select count(*) from public.modifier_options o
               where o.modifier_id = g.id and o.id = any(v_opts)) > g.max_select
    ) then
      raise exception 'guest order: too many options' using errcode = '22023';
    end if;

    v_note := nullif(left(btrim(coalesce(e->>'note', '')), 300), '');
    v_note := nullif(concat_ws(p_note_sep, v_opt_names, v_note), '');

    -- KDS routing is computed in the browser; keep it only if it's this
    -- restaurant's station.
    v_station := null;
    if nullif(e->>'station_id', '') is not null then
      select ks.id into v_station
        from public.kds_stations ks
       where ks.id = (e->>'station_id')::uuid and ks.restaurant_id = p_restaurant_id;
    end if;

    v_out := v_out || jsonb_build_object(
      'menu_item_id', m.id,
      'item_name',    m.name,
      'item_price',   (case when p_channel = 'delivery' then coalesce(m.delivery_price, m.price) else m.price end) + v_opt_price,
      'qty',          v_qty,
      'note',         v_note,
      'station_id',   v_station
    );
  end loop;

  return v_out;
end $function$
;
