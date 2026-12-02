begin;

alter table public.online_product_details add column description_parts jsonb
  check (jsonb_typeof(description_parts) = 'object' and octet_length(description_parts::text) <= 24000);

create table azul_storefront.order_tracking (
  order_id uuid primary key references public.online_orders(id) on delete cascade,
  key_hash bytea not null unique check (octet_length(key_hash) = 32),
  delivery_eta text check (length(delivery_eta) <= 80)
);
alter table azul_storefront.order_tracking enable row level security;
revoke all on azul_storefront.order_tracking from public, anon, authenticated;

-- Checkout still uses the existing stock, price, payment attribution and idempotency checks.
create function public.submit_storefront_order_tracked(
  p_org_id uuid, p_request_id uuid, p_customer_name text, p_customer_phone text,
  p_customer_address text, p_items jsonb, p_delivery jsonb, p_attribution jsonb,
  p_source text, p_tracking_key text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_area text := trim(coalesce(p_delivery->>'area', ''));
  v_zones jsonb;
  v_eta text;
  v_order_id uuid;
  v_hash bytea;
  v_result jsonb;
  v_trackable boolean;
begin
  if p_org_id is null or p_request_id is null or p_tracking_key is null
    or octet_length(p_tracking_key) <> 64 or p_tracking_key !~ '^[0-9a-f]{64}$'
    or jsonb_typeof(p_delivery) is distinct from 'object' or length(v_area) > 100 then
    return jsonb_build_object('ok', false, 'message', 'Verifique os dados da encomenda.');
  end if;
  v_hash := sha256(decode(p_tracking_key, 'hex'));

  perform pg_advisory_xact_lock(hashtextextended(p_org_id::text || ':' || p_request_id::text, 0));
  select id into v_order_id from public.online_orders
  where organization_id = p_org_id and checkout_request_id = p_request_id;

  if v_order_id is null then
    select case when jsonb_typeof(storefront_preferences->'delivery_zones') = 'array'
      then storefront_preferences->'delivery_zones' else '[]'::jsonb end
    into v_zones from public.online_store_settings where organization_id = p_org_id and active for share;
    select nullif(trim(left(zone->>'eta', 80)), '') into v_eta
    from jsonb_array_elements(v_zones) as zones(zone)
    where v_area <> '' and lower(trim(zone->>'name')) = lower(v_area)
    limit 1;
    if v_eta is distinct from nullif(trim(p_delivery->>'eta'), '') then
      return jsonb_build_object('ok', false, 'error', 'delivery_quote', 'delivery_zones', v_zones,
        'message', 'O prazo de entrega mudou. Confira os dados e confirme novamente.');
    end if;
  end if;

  v_result := public.submit_storefront_order_with_source(p_org_id, p_request_id, p_customer_name,
    p_customer_phone, p_customer_address, p_items, p_delivery, p_attribution, p_source);
  if v_result->'ok' is distinct from 'true'::jsonb then return v_result; end if;

  if v_order_id is null then
    v_order_id := (v_result->'order'->>'id')::uuid;
    insert into azul_storefront.order_tracking (order_id, key_hash, delivery_eta)
    values (v_order_id, v_hash, v_eta);
  end if;
  select t.delivery_eta into v_eta from azul_storefront.order_tracking t
  where t.order_id = v_order_id and t.key_hash = v_hash;
  v_trackable := found;

  return jsonb_set(v_result, '{order}', (v_result->'order') || jsonb_build_object(
    'tracking_available', v_trackable, 'delivery_eta', v_eta));
end;
$$;

-- The capability grants access to status only. Never return address, phone or customer identity.
create function public.get_storefront_order_status(p_tracking_key text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_status jsonb;
begin
  if p_tracking_key is null or octet_length(p_tracking_key) <> 64 or p_tracking_key !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  select jsonb_build_object(
    'order_number', orders.order_number,
    'store_name', settings.store_name,
    'status', orders.status,
    'scheduled_for', case when orders.status in ('confirmed', 'planned', 'preparing') then orders.scheduled_for end,
    'delivery_eta', case when orders.status in ('pending', 'confirmed', 'planned', 'preparing') then tracking.delivery_eta end
  ) into v_status
  from azul_storefront.order_tracking tracking
  join public.online_orders orders on orders.id = tracking.order_id
  left join public.online_store_settings settings on settings.organization_id = orders.organization_id
  where tracking.key_hash = sha256(decode(p_tracking_key, 'hex'));
  return v_status;
end;
$$;

revoke all on function public.submit_storefront_order_tracked(uuid,uuid,text,text,text,jsonb,jsonb,jsonb,text,text),
  public.get_storefront_order_status(text) from public, anon, authenticated;
grant execute on function public.submit_storefront_order_tracked(uuid,uuid,text,text,text,jsonb,jsonb,jsonb,text,text),
  public.get_storefront_order_status(text) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
