alter table public.online_store_settings
  add column if not exists storefront_preferences jsonb not null default '{}'::jsonb
  check (jsonb_typeof(storefront_preferences) = 'object' and octet_length(storefront_preferences::text) <= 24000);

alter table public.online_orders
  add column if not exists checkout_delivery_zone text,
  add column if not exists checkout_delivery_fee numeric
  check (checkout_delivery_fee between 0 and 1000000000);

create or replace function azul_storefront.compact(p_data jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_org uuid := (p_data->'store'->>'organization_id')::uuid;
  v_preferences jsonb;
begin
  if v_org is null then
    return p_data;
  end if;

  select storefront_preferences into v_preferences
    from public.online_store_settings where organization_id = v_org and active;
  p_data := jsonb_set(p_data, '{store,storefront_preferences}', jsonb_build_object(
    'delivery_zones', case when jsonb_typeof(v_preferences->'delivery_zones') = 'array'
      then v_preferences->'delivery_zones' else '[]'::jsonb end,
    'size_guides', case when jsonb_typeof(v_preferences->'size_guides') = 'array'
      then v_preferences->'size_guides' else '[]'::jsonb end));
  p_data := jsonb_set(p_data, '{store,logo_url}', coalesce(
    to_jsonb(azul_storefront.image_reference(p_data->'store'->>'logo_url', v_org, 'logo')), 'null'));
  if jsonb_typeof(p_data->'store'->'hero_slides') = 'array' then
    p_data := jsonb_set(p_data, '{store,hero_slides}', coalesce((
      select jsonb_agg(case when slide ? 'image_url' then jsonb_set(slide, '{image_url}',
        coalesce(to_jsonb(azul_storefront.image_reference(slide->>'image_url', v_org, 'hero')), 'null'))
        else slide end order by position)
      from jsonb_array_elements(p_data->'store'->'hero_slides') with ordinality as slides(slide, position)
    ), '[]'));
  end if;
  return p_data;
end;
$$;

create or replace function public.submit_storefront_order(
  p_org_id uuid, p_request_id uuid, p_customer_name text, p_customer_phone text,
  p_customer_address text, p_items jsonb, p_delivery jsonb, p_attribution jsonb default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_area text := trim(coalesce(p_delivery->>'area', ''));
  v_expected_fee numeric;
  v_order public.online_orders%rowtype;
  v_existing boolean;
  v_zones jsonb;
  v_fee numeric;
  v_result jsonb;
begin
  if p_org_id is null or p_request_id is null or length(v_area) > 100
    or jsonb_typeof(p_delivery) is distinct from 'object'
    or coalesce(jsonb_typeof(p_delivery->'fee'), 'null') not in ('number', 'null') then
    return jsonb_build_object('ok', false, 'message', 'Verifique os dados de entrega.');
  end if;
  v_expected_fee := (p_delivery->>'fee')::numeric;

  -- Use the checkout lock so that concurrent retries see the same saved quote and order.
  perform pg_advisory_xact_lock(hashtextextended(p_org_id::text || ':' || p_request_id::text, 0));
  select * into v_order from public.online_orders
    where organization_id = p_org_id and checkout_request_id = p_request_id;
  v_existing := found;

  if v_existing then
    if v_order.checkout_delivery_zone is distinct from nullif(v_area, '')
      or v_order.checkout_delivery_fee is distinct from v_expected_fee then
      return jsonb_build_object('ok', false, 'message', 'A entrega foi alterada. Volte a confirmar o pedido.');
    end if;
  else
    select case when jsonb_typeof(storefront_preferences->'delivery_zones') = 'array'
      then storefront_preferences->'delivery_zones' else '[]'::jsonb end
      into v_zones from public.online_store_settings where organization_id = p_org_id and active;
    select case when jsonb_typeof(zone->'fee') = 'number' then
      case when (zone->>'fee')::numeric between 0 and 1000000000 then (zone->>'fee')::numeric end end
      into v_fee from jsonb_array_elements(v_zones) as zones(zone)
      where lower(trim(zone->>'name')) = lower(v_area) and v_area <> ''
      limit 1;
    if v_fee is distinct from v_expected_fee then
      return jsonb_build_object('ok', false, 'error', 'delivery_quote', 'delivery_zones', v_zones,
        'message', 'O valor da entrega mudou. Confira o novo total e confirme novamente.');
    end if;
  end if;

  v_result := public.submit_online_order_with_meta(p_org_id, p_request_id, p_customer_name,
    p_customer_phone, p_customer_address, p_items, p_attribution);
  if v_result->'ok' is distinct from 'true'::jsonb then
    return v_result;
  end if;

  if not v_existing then
    update public.online_orders
      set checkout_delivery_zone = nullif(v_area, ''),
          checkout_delivery_fee = v_fee,
          whatsapp_message = whatsapp_message || E'\n\n' ||
            case when v_fee is null then 'Entrega a confirmar.'
            else 'Entrega: ' || trim_scale(v_fee)::text || ' Kz' || E'\n' ||
              'Total a pagar: ' || trim_scale(total + v_fee)::text || ' Kz' end
      where id = (v_result->'order'->>'id')::uuid and organization_id = p_org_id
      returning * into v_order;
  end if;

  return jsonb_set(v_result, '{order}', (v_result->'order') || jsonb_build_object(
    'delivery_zone', v_order.checkout_delivery_zone,
    'delivery_fee', v_order.checkout_delivery_fee,
    'payable_total', case when v_order.checkout_delivery_fee is not null then v_order.total + v_order.checkout_delivery_fee end,
    'whatsapp_message', v_order.whatsapp_message));
end;
$$;

revoke all on function public.submit_storefront_order(uuid,uuid,text,text,text,jsonb,jsonb,jsonb)
  from public, anon, authenticated;
grant execute on function public.submit_storefront_order(uuid,uuid,text,text,text,jsonb,jsonb,jsonb)
  to anon, authenticated;

notify pgrst, 'reload schema';
