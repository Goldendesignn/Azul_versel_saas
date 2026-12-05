begin;

create table azul_storefront.campaigns (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.online_store_settings(organization_id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  kind text not null check (kind in ('sale','flash','shipping','coupon','bundle','stock')),
  enabled boolean not null default false,
  starts_at timestamptz,
  ends_at timestamptz,
  code text check (code ~ '^[A-Z0-9_-]{3,24}$'),
  rules jsonb not null,
  created_at timestamptz not null default now(),
  check (starts_at is null or ends_at is null or ends_at > starts_at),
  check (kind <> 'flash' or ends_at is not null),
  check ((kind = 'coupon') = (code is not null))
);
create index storefront_campaigns_org_idx on azul_storefront.campaigns (organization_id, created_at desc);
create unique index storefront_campaigns_code_idx on azul_storefront.campaigns (organization_id, code) where code is not null;
alter table azul_storefront.campaigns enable row level security;
revoke all on azul_storefront.campaigns from public, anon, authenticated;

create table azul_storefront.campaign_orders (
  order_id uuid not null references public.online_orders(id) on delete cascade,
  campaign_id uuid not null references azul_storefront.campaigns(id),
  name text not null,
  discount numeric not null check (discount >= 0),
  delivery_discount numeric not null check (delivery_discount >= 0),
  primary key (order_id, campaign_id)
);
create index storefront_campaign_orders_campaign_idx on azul_storefront.campaign_orders (campaign_id);
alter table azul_storefront.campaign_orders enable row level security;
revoke all on azul_storefront.campaign_orders from public, anon, authenticated;

alter table public.online_orders add column checkout_discount numeric not null default 0 check (checkout_discount >= 0);
alter table public.online_orders add column checkout_delivery_discount numeric not null default 0 check (checkout_delivery_discount >= 0);

create function azul_storefront.campaign_matches(p_rules jsonb, p_id text, p_category text)
returns boolean language sql immutable set search_path = '' as $$
  select ((p_rules->'products' = '[]'::jsonb) and (p_rules->'categories' = '[]'::jsonb))
    or (p_rules->'products' ? p_id)
    or (p_rules->'categories' ? lower(coalesce(nullif(trim(p_category),''),'Sem categoria')));
$$;

create function public.manage_storefront_campaign(p_org_id uuid, p_campaign jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_kind text;
  v_name text;
  v_code text;
  v_rules jsonb;
  v_starts timestamptz;
  v_ends timestamptz;
  v_saved azul_storefront.campaigns;
  v_rows jsonb;
begin
  if auth.uid() is null or not coalesce(public.is_org_owner(p_org_id), false) then
    raise exception 'Disponível para o proprietário da organização.' using errcode = '42501';
  end if;
  if p_campaign is null then
    select coalesce(jsonb_agg(to_jsonb(c) order by c.created_at desc), '[]') into v_rows
    from azul_storefront.campaigns c where c.organization_id = p_org_id;
    return v_rows;
  end if;
  if octet_length(p_campaign::text) > 16000 or jsonb_typeof(p_campaign) <> 'object' then
    raise exception 'Configuração inválida.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('campaign:' || p_org_id::text, 0));
  v_id := nullif(p_campaign->>'id','')::uuid;
  if v_id is not null and p_campaign ? 'pause' then
    update azul_storefront.campaigns set enabled = false where id = v_id and organization_id = p_org_id
      returning * into v_saved;
    if not found then raise exception 'Campanha indisponível.' using errcode = '22023'; end if;
    return to_jsonb(v_saved);
  end if;
  if v_id is null and (select count(*) from azul_storefront.campaigns where organization_id = p_org_id and enabled) >= 30
    and coalesce((p_campaign->>'enabled')::boolean, false) then
    raise exception 'Pode manter até 30 campanhas ativas ou agendadas.' using errcode = '22023';
  end if;
  v_kind := p_campaign->>'kind';
  v_name := trim(p_campaign->>'name');
  v_code := case when v_kind = 'coupon' then upper(trim(p_campaign->>'code')) end;
  v_starts := nullif(p_campaign->>'starts_at','')::timestamptz;
  v_ends := nullif(p_campaign->>'ends_at','')::timestamptz;
  v_rules := p_campaign->'rules';
  if v_kind is null or v_kind not in ('sale','flash','shipping','coupon','bundle','stock')
    or coalesce(length(v_name),0) not between 1 and 80
    or (v_kind = 'coupon' and coalesce(v_code,'') !~ '^[A-Z0-9_-]{3,24}$')
    or (v_kind = 'flash' and v_ends is null)
    or (v_starts is not null and not isfinite(v_starts)) or (v_ends is not null and not isfinite(v_ends))
    or (v_ends <= v_starts)
    or jsonb_typeof(v_rules) is distinct from 'object'
    or jsonb_typeof(v_rules->'products') is distinct from 'array'
    or jsonb_typeof(v_rules->'categories') is distinct from 'array'
    or jsonb_typeof(v_rules->'zones') is distinct from 'array' then
    raise exception 'Verifique o nome, as datas e as condições da campanha.' using errcode = '22023';
  end if;
  if jsonb_array_length(v_rules->'products') > 150 or jsonb_array_length(v_rules->'categories') > 40
    or jsonb_array_length(v_rules->'zones') > 40
    or length(coalesce(v_rules->>'description','')) > 220
    or coalesce(v_rules->>'color','') !~ '^#[a-fA-F0-9]{6}$'
    or coalesce(v_rules->>'foreground','') !~ '^#[a-fA-F0-9]{6}$'
    or (coalesce(v_rules->>'image','') <> '' and (length(v_rules->>'image') > 500 or v_rules->>'image' !~ '^https://[^[:space:]]+$'))
    or coalesce(v_rules->>'placement','') not in ('shop','product','both','none')
    or coalesce(v_rules->>'mode','') not in ('percent','fixed','kit')
    or jsonb_typeof(v_rules->'value') is distinct from 'number'
    or jsonb_typeof(v_rules->'minimum') is distinct from 'number'
    or jsonb_typeof(v_rules->'quantity') is distinct from 'number'
    or jsonb_typeof(v_rules->'limit') is distinct from 'number'
    or jsonb_typeof(v_rules->'threshold') is distinct from 'number'
    or jsonb_typeof(v_rules->'countdown') is distinct from 'number'
    or jsonb_typeof(v_rules->'stackable') is distinct from 'boolean' then
    raise exception 'Verifique os limites e o aspeto da campanha.' using errcode = '22023';
  end if;
  if (v_rules->>'value')::numeric not between 0 and 999999999
    or (v_rules->>'minimum')::numeric not between 0 and 999999999
    or (v_rules->>'quantity')::numeric not between 2 and 100
    or (v_rules->>'limit')::numeric not between 0 and 1000000
    or (v_rules->>'threshold')::numeric not between 1 and 99
    or (v_rules->>'countdown')::numeric not between 0 and 720
    or (v_kind in ('sale','flash','coupon','bundle') and (v_rules->>'value')::numeric <= 0)
    or (v_rules->>'mode' = 'percent' and (v_rules->>'value')::numeric > 100)
    or (v_rules->>'mode' = 'kit' and (v_kind <> 'bundle' or jsonb_array_length(v_rules->'products') < 2))
    or exists (select 1 from jsonb_array_elements_text(v_rules->'products') as ids(id)
      where id is null or id !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')
    or exists (select 1 from jsonb_array_elements_text(v_rules->'categories') as names(name)
      where coalesce(length(name), 0) not between 1 and 100 or name <> lower(trim(name)))
    or exists (select 1 from jsonb_array_elements_text(v_rules->'zones') as names(name)
      where coalesce(length(name), 0) not between 1 and 100 or name <> lower(trim(name))) then
    raise exception 'Verifique os valores, os produtos e as zonas selecionadas.' using errcode = '22023';
  end if;
  if v_id is null then
    insert into azul_storefront.campaigns (organization_id,name,kind,enabled,starts_at,ends_at,code,rules)
    values (p_org_id,v_name,v_kind,coalesce((p_campaign->>'enabled')::boolean,false),v_starts,v_ends,v_code,v_rules)
    returning * into v_saved;
  else
    update azul_storefront.campaigns set name = v_name, kind = v_kind,
      enabled = coalesce((p_campaign->>'enabled')::boolean,false), starts_at = v_starts, ends_at = v_ends,
      code = v_code, rules = v_rules
    where id = v_id and organization_id = p_org_id returning * into v_saved;
    if not found then raise exception 'Campanha indisponível.' using errcode = '22023'; end if;
  end if;
  return to_jsonb(v_saved);
exception when unique_violation then
  raise exception 'Já existe uma campanha com este código.' using errcode = '22023';
end;
$$;

create function public.get_storefront_campaigns(p_org_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('server_time',now(),'offers',coalesce(jsonb_agg(jsonb_build_object(
    'id',c.id,'name',c.name,'kind',c.kind,'ends_at',c.ends_at,
    'rules', c.rules - array['limit','stackable']
  ) order by (c.kind = 'flash') desc, c.created_at desc), '[]'))
  from azul_storefront.campaigns c
  join public.online_store_settings s on s.organization_id = c.organization_id and s.active
  where c.organization_id = p_org_id and c.enabled and c.kind <> 'coupon'
    and (c.starts_at is null or c.starts_at <= now()) and (c.ends_at is null or c.ends_at > now());
$$;

create function public.get_storefront_campaign_products(p_org_id uuid, p_campaign uuid, p_offset integer default 0)
returns jsonb language sql stable security definer set search_path = '' as $$
  with selected as (
    select c.rules from azul_storefront.campaigns c
    join public.online_store_settings s on s.organization_id = c.organization_id and s.active
    where c.organization_id = p_org_id and c.id = p_campaign and c.enabled and c.kind in ('sale','flash','bundle')
      and (c.starts_at is null or c.starts_at <= now()) and (c.ends_at is null or c.ends_at > now())
  ), page as (
    select product from selected
    cross join lateral jsonb_array_elements(public.get_storefront_page(p_org_id, null::text, null::uuid)->'products')
      with ordinality as items(product, position)
    where azul_storefront.campaign_matches(rules,product->>'id',product->>'category')
      and coalesce((product->>'stock_shop')::numeric,0) > 0
    order by position offset least(greatest(coalesce(p_offset,0),0),10000) limit 25
  )
  select jsonb_build_object('ok',exists(select 1 from selected),'products',coalesce(jsonb_agg(product),'[]')) from page;
$$;

-- The submitted merchandise prices are verified by the existing checkout before any award is saved.
create function azul_storefront.campaign_quote(
  p_org_id uuid, p_items jsonb, p_area text, p_code text, p_campaign uuid, p_now timestamptz
)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_result jsonb;
  v_area text := lower(trim(coalesce(p_area,'')));
  v_code text := upper(trim(coalesce(p_code,'')));
begin
  if jsonb_typeof(p_items) is distinct from 'array' or length(v_area) > 100 or length(v_code) > 24 then return null; end if;
  if jsonb_array_length(p_items) not between 1 and 100 then return null; end if;
  if exists (select 1 from jsonb_array_elements(p_items) line
    where coalesce(line->>'product_id','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      or coalesce(line->>'quantity','') !~ '^[1-9][0-9]{0,4}$'
      or jsonb_typeof(line->'expected_price') is distinct from 'number'
      or not (case when jsonb_typeof(line->'expected_price') = 'number'
        then (line->>'expected_price')::numeric between 0 and 999999999999 else false end)) then return null;
  end if;
  with store as (
    select organization_id, storefront_preferences->'delivery_zones' as zones
    from public.online_store_settings where organization_id = p_org_id and active
  ), delivery as (
    select case when jsonb_typeof(zone->'fee') = 'number'
      and (zone->>'fee')::numeric between 0 and 1000000000 then (zone->>'fee')::numeric end as fee
    from store cross join lateral jsonb_array_elements(case when jsonb_typeof(zones) = 'array'
      then zones else '[]' end) zone where lower(trim(zone->>'name')) = v_area and v_area <> '' limit 1
  ), lines as (
    select item.product_id, item.quantity, item.expected_price*item.quantity as amount,
      coalesce(nullif(d.online_category,''),p.category) as category
    from jsonb_to_recordset(p_items) as item(product_id uuid,quantity integer,expected_price numeric)
    join public.products p on p.id = item.product_id and p.organization_id = p_org_id
    left join public.online_product_details d on d.product_id = p.id and d.organization_id = p_org_id and d.active
  ), basket as (
    select coalesce(sum(amount),0) as amount from lines
  ), available as (
    select c.* from azul_storefront.campaigns c join store using (organization_id)
    where c.enabled and c.kind <> 'stock'
      and (c.kind <> 'coupon' or (c.code = v_code and (
        (c.rules->>'limit')::int = 0 or (select count(*) from azul_storefront.campaign_orders use where use.campaign_id = c.id) < (c.rules->>'limit')::int)))
      and (c.starts_at is null or c.starts_at <= p_now) and (c.ends_at is null or c.ends_at > p_now)
  ), eligible as (
    select c.*, (c.rules->>'value')::numeric as value, (c.rules->>'minimum')::numeric as minimum,
      totals.amount, totals.quantity, totals.distinct_products, totals.kit_cost
    from available c cross join lateral (
      select coalesce(sum(amount),0) amount, coalesce(sum(quantity),0) quantity,
        count(distinct product_id) distinct_products,
        (select sum(unit_price) from (
          select min(l.amount/l.quantity) unit_price from lines l
          where c.rules->'products' ? l.product_id::text group by l.product_id
        ) kit) kit_cost
      from lines where azul_storefront.campaign_matches(c.rules, product_id::text, category)
    ) totals
  ), merchandise as (
    select e.*, least(greatest(b.amount - 0.01,0), round(e.amount,2), greatest(0, round(case e.rules->>'mode'
      when 'kit' then case when e.distinct_products >= jsonb_array_length(e.rules->'products')
        and not exists (select 1 from jsonb_array_elements_text(e.rules->'products') as ids(id)
          where not exists (select 1 from lines where product_id::text = ids.id))
        then e.kit_cost - e.value else 0 end
      when 'percent' then e.amount * e.value / 100
      else e.value end,2))) as discount
    from eligible e cross join basket b where e.kind in ('sale','flash','bundle','coupon')
      and e.amount > 0 and b.amount >= e.minimum
      and (e.kind <> 'bundle' or e.rules->>'mode' = 'kit' or e.quantity >= (e.rules->>'quantity')::integer)
  ), auto as (
    select * from merchandise where kind <> 'coupon' and discount > 0
    order by discount desc, (id = p_campaign) desc nulls last, (kind = 'flash') desc, id limit 1
  ), coupon as (
    select * from merchandise where kind = 'coupon' and discount > 0 limit 1
  ), stackable as (
    select * from merchandise where kind <> 'coupon' and discount > 0 and rules->'stackable' = 'true'
    order by discount desc, (id = p_campaign) desc nulls last, id limit 1
  ), choices as (
    select discount, 1 as tie, jsonb_build_array(jsonb_build_object('id',id,'name',name,'discount',discount)) as awards from auto
    union all
    select discount, 2, jsonb_build_array(jsonb_build_object('id',id,'name',name,'discount',discount)) from coupon
    union all
    select least(a.discount + c.discount,b.amount-0.01), 3, jsonb_build_array(
      jsonb_build_object('id',a.id,'name',a.name,'discount',a.discount),
      jsonb_build_object('id',c.id,'name',c.name,'discount',least(c.discount,b.amount-0.01-a.discount)))
    from stackable a cross join coupon c cross join basket b
    where c.rules->'stackable' = 'true' and a.discount < b.amount-0.01
  ), best as (
    select * from choices order by discount desc, tie desc limit 1
  ), shipping as (
    select e.id,e.name,e.minimum,d.fee,b.amount-coalesce(best.discount,0) as net
    from eligible e cross join delivery d cross join basket b left join best on true
    where e.kind = 'shipping' and d.fee > 0 and (e.rules->'zones' = '[]'::jsonb or e.rules->'zones' ? v_area)
    order by e.minimum,e.id limit 1
  ), awards as (
    select coalesce(best.awards,'[]'::jsonb) ||
      case when s.net >= s.minimum then jsonb_build_array(
        jsonb_build_object('id',s.id,'name',s.name,'delivery_discount',s.fee)) else '[]'::jsonb end as rows,
      coalesce(best.discount,0) as discount,
      case when s.net >= s.minimum then s.fee else 0 end as delivery_discount,
      greatest(s.minimum-s.net,0) as remaining,
      s.id is not null as shipping_available
    from basket left join best on true left join shipping s on true
  )
  select jsonb_build_object('discount',discount,'delivery_discount',delivery_discount,
    'fee',(select fee from delivery)-delivery_discount,
    'remaining',case when shipping_available then remaining end, 'awards',rows,
    'coupon_applied', exists (select 1 from coupon c cross join jsonb_array_elements(rows) row
      where row->>'id' = c.id::text and (row->>'discount')::numeric > 0))
  into v_result from awards;
  return v_result;
end;
$$;

create function public.quote_storefront_campaigns(p_org_id uuid, p_items jsonb, p_area text, p_code text, p_campaign uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select azul_storefront.campaign_quote(p_org_id,p_items,p_area,p_code,p_campaign,now());
$$;

create function public.submit_storefront_campaign_order(
  p_org_id uuid, p_request_id uuid, p_customer_name text, p_customer_phone text,
  p_customer_address text, p_items jsonb, p_delivery jsonb, p_attribution jsonb,
  p_source text, p_tracking_key text, p_offer jsonb
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_quote jsonb;
  v_order public.online_orders%rowtype;
  v_result jsonb;
  v_existing boolean;
  v_id uuid;
  v_campaign uuid;
  v_discount numeric;
  v_delivery_discount numeric;
  v_details text;
  v_message text;
begin
  if p_org_id is null or p_request_id is null or coalesce(p_tracking_key,'') !~ '^[0-9a-f]{64}$'
    or (p_offer is not null and (jsonb_typeof(p_offer) <> 'object' or length(p_offer::text) > 10000)) then
    return jsonb_build_object('ok',false,'message','Verifique os dados da encomenda.');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_org_id::text || ':' || p_request_id::text,0));
  select * into v_order from public.online_orders where organization_id = p_org_id and checkout_request_id = p_request_id;
  v_existing := found;
  if v_existing then
    if v_order.checkout_delivery_discount > 0 then
      if p_delivery->'fee' is distinct from to_jsonb(v_order.checkout_delivery_fee+v_order.checkout_delivery_discount) then
        return jsonb_build_object('ok',false,'message','A entrega foi alterada. Volte a confirmar o pedido.');
      end if;
      p_delivery := jsonb_set(p_delivery,'{fee}',to_jsonb(v_order.checkout_delivery_fee));
    end if;
  else
    if exists (select 1 from azul_storefront.campaigns where organization_id = p_org_id and enabled and kind <> 'stock') then
      perform pg_advisory_xact_lock(hashtextextended('campaign:' || p_org_id::text,0));
    end if;
    if coalesce(p_offer->>'id','') ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
      v_campaign := (p_offer->>'id')::uuid;
    end if;
    v_quote := azul_storefront.campaign_quote(p_org_id,p_items,p_delivery->>'area',p_offer->>'code',v_campaign,clock_timestamp());
    if v_quote is null then return jsonb_build_object('ok',false,'message','Verifique o carrinho.'); end if;
    v_discount := (v_quote->>'discount')::numeric;
    v_delivery_discount := (v_quote->>'delivery_discount')::numeric;
    if v_quote->'awards' is distinct from coalesce(p_offer->'awards','[]') then
      insert into azul_storefront.checkout_outcomes (organization_id, request_id)
        select organization_id,p_request_id from public.online_store_settings
        where organization_id = p_org_id and active on conflict do nothing;
      return jsonb_build_object('ok',false,'error','campaign_quote','quote',v_quote,
        'message','A oferta mudou. Confira o novo total e confirme novamente.');
    end if;
  end if;

  v_result := public.submit_storefront_order_tracked(p_org_id,p_request_id,p_customer_name,p_customer_phone,
    p_customer_address,p_items,p_delivery,p_attribution,p_source,p_tracking_key);
  if v_result->'ok' is distinct from 'true'::jsonb or v_existing then return v_result; end if;
  v_id := (v_result->'order'->>'id')::uuid;
  if v_discount = 0 and v_delivery_discount = 0 then return v_result; end if;

  insert into azul_storefront.campaign_orders (order_id,campaign_id,name,discount,delivery_discount)
  select v_id,(award->>'id')::uuid,award->>'name',coalesce((award->>'discount')::numeric,0),
    coalesce((award->>'delivery_discount')::numeric,0) from jsonb_array_elements(v_quote->'awards') award;
  select string_agg(name || ': -' || trim_scale(discount+delivery_discount)::text || ' Kz', E'\n' order by name)
    into v_details from azul_storefront.campaign_orders where order_id = v_id;
  -- Keep the previous merchandise lines and replace the undiscounted delivery summary.
  select regexp_replace(whatsapp_message,E'\\n\\n(Entrega a confirmar\\.\\s*$|Entrega: [0-9.]+ Kz\\nTotal a pagar: [0-9.]+ Kz\\s*$)','')
    into v_message from public.online_orders where id = v_id and organization_id = p_org_id;
  v_message := regexp_replace(v_message, E'\\n\\nTotal: ([0-9.]+) Kz\\n\\nNome: ',
    E'\n\nSubtotal dos artigos: \\1 Kz\n\nNome: ');
  update public.online_orders set total = total-v_discount, checkout_discount = v_discount,
    checkout_delivery_fee = checkout_delivery_fee-v_delivery_discount, checkout_delivery_discount = v_delivery_discount,
    whatsapp_message = v_message || E'\n\n' || v_details || E'\n' ||
      case when checkout_delivery_fee is null
        then 'Produtos com desconto: ' || trim_scale(total-v_discount)::text || E' Kz\nEntrega a confirmar.'
        else 'Entrega: ' || trim_scale(checkout_delivery_fee-v_delivery_discount)::text || E' Kz\nTotal a pagar: ' ||
          trim_scale(total-v_discount+checkout_delivery_fee-v_delivery_discount)::text || ' Kz' end
  where id = v_id and organization_id = p_org_id returning * into v_order;

  return jsonb_set(v_result,'{order}',v_result->'order' || jsonb_build_object(
    'total',v_order.total,'delivery_fee',v_order.checkout_delivery_fee,
    'payable_total',v_order.total+v_order.checkout_delivery_fee,'whatsapp_message',v_order.whatsapp_message));
end;
$$;

create function public.get_storefront_campaign_report(p_org_id uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not coalesce(public.is_org_owner(p_org_id),false) then
    raise exception 'Disponível para o proprietário da organização.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to)
    or p_to < p_from or p_to-p_from > 365 then
    raise exception 'Selecione um período válido.' using errcode = '22023';
  end if;
  return (select coalesce(jsonb_agg(to_jsonb(report) order by report.received desc,report.orders desc,report.name),'[]')
    from (
      select a.campaign_id,max(a.name) as name,count(*) as orders,
        count(*) filter (where o.status = 'delivered') as delivered,count(p.order_id) as paid,
        sum(a.discount) as discount,sum(a.delivery_discount) as delivery_discount,
        coalesce(sum(p.amount),0) as received
      from public.online_orders o join azul_storefront.campaign_orders a on a.order_id = o.id
      left join public.online_order_payments p on p.order_id = o.id and p.organization_id = o.organization_id
      where o.organization_id = p_org_id and o.created_at >= p_from::timestamp at time zone 'Africa/Luanda'
        and o.created_at < (p_to+1)::timestamp at time zone 'Africa/Luanda'
      group by a.campaign_id order by received desc,orders desc limit 100
    ) report);
end;
$$;

revoke all on function azul_storefront.campaign_matches(jsonb,text,text),
  azul_storefront.campaign_quote(uuid,jsonb,text,text,uuid,timestamptz),
  public.manage_storefront_campaign(uuid,jsonb),public.get_storefront_campaign_report(uuid,date,date),
  public.get_storefront_campaigns(uuid), public.get_storefront_campaign_products(uuid,uuid,integer),
  public.quote_storefront_campaigns(uuid,jsonb,text,text,uuid),
  public.submit_storefront_campaign_order(uuid,uuid,text,text,text,jsonb,jsonb,jsonb,text,text,jsonb)
  from public, anon, authenticated;
grant execute on function public.manage_storefront_campaign(uuid,jsonb),public.get_storefront_campaign_report(uuid,date,date)
  to authenticated;
grant execute on function public.get_storefront_campaigns(uuid),public.get_storefront_campaign_products(uuid,uuid,integer),
  public.quote_storefront_campaigns(uuid,jsonb,text,text,uuid),
  public.submit_storefront_campaign_order(uuid,uuid,text,text,text,jsonb,jsonb,jsonb,text,text,jsonb)
  to anon, authenticated;

notify pgrst, 'reload schema';
commit;
