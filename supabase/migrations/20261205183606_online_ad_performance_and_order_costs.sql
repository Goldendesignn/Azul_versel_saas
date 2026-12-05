begin;

create table azul_storefront.ad_daily_entries (
  organization_id uuid not null references public.online_store_settings(organization_id) on delete cascade,
  day date not null,
  ad_id text not null check (ad_id ~ '^[0-9]{1,32}$'),
  product_id uuid not null,
  entries bigint not null check (entries > 0),
  primary key (organization_id, day, ad_id, product_id)
);
alter table azul_storefront.ad_daily_entries enable row level security;
revoke all on azul_storefront.ad_daily_entries from public, anon, authenticated;

-- Keep one request for the standard counters and the landing count. The existing
-- RPC applies the per-store budget and the public-store/origin checks.
create function public.record_storefront_basic_counters(
  p_org_id uuid, p_source text, p_events jsonb, p_ad_id text
)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not public.record_storefront_basic_counters(p_org_id, p_source, p_events) then
    return false;
  end if;
  if p_ad_id ~ '^[0-9]{1,32}$' then
    with landing as (
      select distinct event->>'product' as product_id
      from jsonb_array_elements(p_events) event
      where event->>'kind' = 'product_entry'
        and case when jsonb_typeof(event) = 'object' then (event - 'kind' - 'product') = '{}' else false end
        and event->>'product' ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    )
    insert into azul_storefront.ad_daily_entries as totals (organization_id, day, ad_id, product_id, entries)
    select p_org_id, (now() at time zone 'Africa/Luanda')::date, p_ad_id, p.id, 1
    from landing
    join public.online_store_settings s on s.organization_id = p_org_id and s.active
    join public.products p on p.id = landing.product_id::uuid and p.organization_id = p_org_id
    where s.product_ids ? landing.product_id
    on conflict (organization_id, day, ad_id, product_id) do update set entries = totals.entries + 1;
  end if;
  return true;
end;
$$;
revoke all on function public.record_storefront_basic_counters(uuid,text,jsonb,text) from public, anon, authenticated;
grant execute on function public.record_storefront_basic_counters(uuid,text,jsonb,text) to anon, authenticated;

alter table azul_meta.ads_connections add column ads jsonb;

create or replace function public.save_online_meta_ads_report(
  p_org_id uuid, p_version uuid, p_started_at timestamptz, p_from date, p_to date, p_campaigns jsonb
)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update azul_meta.ads_connections set report_from = p_from, report_to = p_to, campaigns = p_campaigns,
    ads = null, sync_started_at = p_started_at, synced_at = clock_timestamp()
  where organization_id = p_org_id and version = p_version
    and (sync_started_at is null or sync_started_at < p_started_at);
  return found;
end;
$$;

create function public.save_online_meta_ads_report(
  p_org_id uuid, p_version uuid, p_started_at timestamptz, p_from date, p_to date, p_campaigns jsonb, p_ads jsonb
)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_ads is not null and (jsonb_typeof(p_ads) is distinct from 'array' or jsonb_array_length(p_ads) > 2000) then
    raise exception 'Relatório de anúncios inválido.' using errcode = '22023';
  end if;
  if not public.save_online_meta_ads_report(p_org_id, p_version, p_started_at, p_from, p_to, p_campaigns) then
    return false;
  end if;
  update azul_meta.ads_connections set ads = p_ads where organization_id = p_org_id;
  return true;
end;
$$;
revoke all on function public.save_online_meta_ads_report(uuid,uuid,timestamptz,date,date,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.save_online_meta_ads_report(uuid,uuid,timestamptz,date,date,jsonb,jsonb) to service_role;

alter table public.online_orders
  add column actual_delivery_cost numeric(14,2) check (actual_delivery_cost >= 0),
  add column actual_packaging_cost numeric(14,2) check (actual_packaging_cost >= 0);

create table azul_storefront.order_item_purchase_costs (
  item_id uuid primary key references public.online_order_items(id) on delete cascade,
  unit_cost numeric check (unit_cost >= 0)
);
alter table azul_storefront.order_item_purchase_costs enable row level security;
revoke all on azul_storefront.order_item_purchase_costs from public, anon, authenticated;

create function azul_storefront.capture_order_item_purchase_cost()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into azul_storefront.order_item_purchase_costs (item_id, unit_cost)
  values (new.id, (select nullif(p.purchase_price, 0) from public.products p
    where p.id = new.product_id and p.organization_id = new.organization_id and p.purchase_price >= 0));
  return new;
end;
$$;
revoke all on function azul_storefront.capture_order_item_purchase_cost() from public, anon, authenticated;
create trigger capture_online_order_item_purchase_cost after insert on public.online_order_items
  for each row execute function azul_storefront.capture_order_item_purchase_cost();

-- Reuse checkout validation, price checks and tracking. An order entered by a
-- seller is excluded from the public checkout conversion rate and Meta events.
create function public.create_online_whatsapp_order(
  p_org_id uuid, p_request_id uuid, p_customer_name text, p_customer_phone text,
  p_customer_address text, p_items jsonb, p_delivery jsonb, p_tracking_key text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_source text;
  v_result jsonb;
begin
  if auth.uid() is null or not coalesce(public.is_org_member(p_org_id), false) then
    raise exception 'Sem acesso às encomendas da loja.' using errcode = '42501';
  end if;
  if p_request_id is null then
    return jsonb_build_object('ok', false, 'message', 'Verifique os dados da encomenda.');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_org_id::text || ':' || p_request_id::text, 0));
  select source into v_source from public.online_orders
  where organization_id = p_org_id and checkout_request_id = p_request_id;
  if found and v_source <> 'whatsapp_manual' then
    return jsonb_build_object('ok', false, 'message', 'Já existe uma encomenda com esta referência.');
  end if;

  v_result := public.submit_storefront_order_tracked(
    p_org_id, p_request_id, p_customer_name, p_customer_phone, p_customer_address,
    p_items, p_delivery, null, null, p_tracking_key
  );
  delete from azul_storefront.checkout_outcomes
  where organization_id = p_org_id and request_id = p_request_id;
  if v_result->'ok' = 'true'::jsonb and v_source is null then
    update public.online_orders set source = 'whatsapp_manual'
    where id = (v_result->'order'->>'id')::uuid and organization_id = p_org_id;
  end if;
  return v_result;
end;
$$;
revoke all on function public.create_online_whatsapp_order(uuid,uuid,text,text,text,jsonb,jsonb,text)
  from public, anon, authenticated;
grant execute on function public.create_online_whatsapp_order(uuid,uuid,text,text,text,jsonb,jsonb,text)
  to authenticated;

create function public.get_online_ad_performance(p_org_id uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_connection azul_meta.ads_connections%rowtype;
  v_has_ads boolean;
  v_report jsonb;
begin
  if auth.uid() is null or not coalesce(public.is_org_owner(p_org_id), false) then
    raise exception 'Relatório disponível para o proprietário da organização.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to)
    or p_to < p_from or p_to - p_from > 365 then
    raise exception 'Selecione um período válido de até 366 dias.' using errcode = '22023';
  end if;

  select * into v_connection from azul_meta.ads_connections where organization_id = p_org_id;
  v_has_ads := v_connection.ads is not null
    and v_connection.report_from is not distinct from p_from and v_connection.report_to is not distinct from p_to;

  with orders as (
    select o.id, o.source, o.status, o.shipped_at, p.amount, a.ad_id,
      o.actual_delivery_cost as delivery_cost, o.actual_packaging_cost as packaging_cost
    from public.online_orders o
    left join public.online_order_payments p on p.order_id = o.id and p.organization_id = p_org_id
    left join azul_meta.order_attribution a on a.order_id = o.id
    where o.organization_id = p_org_id
      and o.created_at >= p_from::timestamp at time zone 'Africa/Luanda'
      and o.created_at < (p_to + 1)::timestamp at time zone 'Africa/Luanda'
  ), lines as (
    select o.id as order_id, i.product_id, i.product_name, i.quantity, i.total, c.unit_cost, o.amount,
      o.delivery_cost, o.packaging_cost,
      (o.shipped_at is not null or o.status in ('delivered','refused')) and o.delivery_cost is null as missing_delivery,
      (o.shipped_at is not null or o.status in ('delivered','refused')) and o.packaging_cost is null as missing_packaging,
      sum(i.total) over (partition by o.id) as order_subtotal,
      sum(i.quantity) over (partition by o.id) as order_quantity
    from orders o
    join public.online_order_items i on i.order_id = o.id and i.organization_id = p_org_id
    left join azul_storefront.order_item_purchase_costs c on c.item_id = i.id
  ), expenses as (
    select order_id,
      coalesce(sum(quantity * unit_cost) filter (where amount is not null), 0) as purchase_cost,
      count(*) filter (where amount is not null and unit_cost is null) as missing_purchase
    from lines group by order_id
  ), attributed as (
    select o.ad_id, count(*) as orders,
      count(*) filter (where o.amount is not null) as paid,
      count(*) filter (where o.status = 'delivered') as delivered,
      count(*) filter (where o.status = 'refused') as refused,
      coalesce(sum(o.amount), 0) as received,
      coalesce(sum(e.purchase_cost), 0) as purchase_cost,
      coalesce(sum(o.delivery_cost), 0) as delivery_cost,
      coalesce(sum(o.packaging_cost), 0) as packaging_cost,
      coalesce(sum(e.missing_purchase), 0) as missing_purchase,
      count(*) filter (where (o.shipped_at is not null or o.status in ('delivered','refused'))
        and o.delivery_cost is null) as missing_delivery,
      count(*) filter (where (o.shipped_at is not null or o.status in ('delivered','refused'))
        and o.packaging_cost is null) as missing_packaging
    from orders o left join expenses e on e.order_id = o.id
    where o.ad_id is not null group by o.ad_id
  ), landings as (
    select ad_id, product_id, sum(entries) as entries
    from azul_storefront.ad_daily_entries
    where organization_id = p_org_id and day between p_from and p_to
    group by ad_id, product_id
  ), landing_totals as (
    select ad_id, sum(entries) as entries from landings group by ad_id
  ), ads as (
    select * from jsonb_to_recordset(case when v_has_ads then v_connection.ads else '[]'::jsonb end) as insight(
      ad_id text, campaign_id text, campaign_name text, name text, spend numeric, impressions bigint, link_clicks bigint
    )
  ), ids as (
    select ad_id from ads union select ad_id from landing_totals union select ad_id from attributed
  ), ad_rows as (
    select ids.ad_id, ads.campaign_id, ads.campaign_name, ads.name, ads.spend, ads.impressions, ads.link_clicks,
      coalesce(landing_totals.entries, 0) as entries, coalesce(a.orders, 0) as orders,
      coalesce(a.paid, 0) as paid, coalesce(a.delivered, 0) as delivered, coalesce(a.refused, 0) as refused,
      coalesce(a.received, 0) as received, coalesce(a.purchase_cost, 0) as purchase_cost,
      coalesce(a.delivery_cost, 0) as delivery_cost, coalesce(a.packaging_cost, 0) as packaging_cost,
      coalesce(a.missing_purchase, 0) as missing_purchase, coalesce(a.missing_delivery, 0) as missing_delivery,
      coalesce(a.missing_packaging, 0) as missing_packaging
    from ids left join ads using (ad_id) left join landing_totals using (ad_id)
    left join attributed a using (ad_id)
  ), shares as (
    select *, case when order_subtotal > 0 then total / order_subtotal
      else quantity::numeric / nullif(order_quantity, 0) end as share
    from lines
  ), product_sales as (
    select product_id, max(product_name) as name,
      sum(quantity) filter (where amount is not null) as paid_units,
      coalesce(sum(amount * share), 0) as received,
      coalesce(sum(quantity * unit_cost) filter (where amount is not null), 0) as purchase_cost,
      coalesce(sum(delivery_cost * share), 0) as delivery_cost,
      coalesce(sum(packaging_cost * share), 0) as packaging_cost,
      count(*) filter (where amount is not null and unit_cost is null) as missing_purchase,
      count(distinct order_id) filter (where missing_delivery) as missing_delivery,
      count(distinct order_id) filter (where missing_packaging) as missing_packaging
    from shares group by product_id, case when product_id is null then product_name end
  ), product_ads as (
    select l.product_id, sum(ads.spend * l.entries / t.entries) as spend
    from landings l join ads using (ad_id) join landing_totals t using (ad_id)
    where v_connection.currency = 'AOA'
    group by l.product_id
  ), product_rows as (
    select coalesce(s.product_id, a.product_id) as product_id, coalesce(s.name, p.name, 'Produto') as name,
      coalesce(s.paid_units, 0) as paid_units, coalesce(s.received, 0) as received,
      coalesce(s.purchase_cost, 0) as purchase_cost, coalesce(s.delivery_cost, 0) as delivery_cost,
      coalesce(s.packaging_cost, 0) as packaging_cost, a.spend,
      coalesce(s.missing_purchase, 0) as missing_purchase, coalesce(s.missing_delivery, 0) as missing_delivery,
      coalesce(s.missing_packaging, 0) as missing_packaging
    from product_sales s full join product_ads a using (product_id)
    left join public.products p on p.id = a.product_id and p.organization_id = p_org_id
  )
  select jsonb_build_object(
    'currency', v_connection.currency, 'timezone', v_connection.timezone_name,
    'meta_synced', v_has_ads, 'ad_count', (select count(*) from ad_rows),
    'orders', (select count(*) from orders),
    'attributed', (select count(*) from orders where ad_id is not null),
    'manual_whatsapp', (select count(*) from orders where source = 'whatsapp_manual'),
    'unallocated_ads', (select coalesce(sum(ads.spend),0) from ads left join landing_totals using (ad_id)
      where landing_totals.ad_id is null and v_connection.currency = 'AOA'),
    'ads', (select coalesce(jsonb_agg(to_jsonb(ad) order by ad.spend desc nulls last, ad.entries desc, ad.ad_id), '[]'::jsonb)
      from (select * from ad_rows order by spend desc nulls last, entries desc, ad_id limit 200) ad),
    'products', (select coalesce(jsonb_agg(to_jsonb(product) order by product.received desc, product.name), '[]'::jsonb)
      from (select * from product_rows order by received desc, name limit 200) product)
  ) into v_report;
  return v_report;
end;
$$;
revoke all on function public.get_online_ad_performance(uuid,date,date) from public, anon, authenticated;
grant execute on function public.get_online_ad_performance(uuid,date,date) to authenticated;

notify pgrst, 'reload schema';
commit;
