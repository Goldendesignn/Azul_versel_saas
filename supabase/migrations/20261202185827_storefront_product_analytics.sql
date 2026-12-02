begin;

create table azul_storefront.analytics_daily (
  organization_id uuid not null references public.online_store_settings(organization_id) on delete cascade,
  day date not null,
  source text not null,
  event_name text not null,
  product_id uuid not null,
  events bigint not null check (events > 0),
  primary key (organization_id, day, source, event_name, product_id)
);

-- Event and visit keys are used briefly for deduplication and rate limits.
create table azul_storefront.analytics_seen (
  organization_id uuid not null references public.online_store_settings(organization_id) on delete cascade,
  event_id uuid not null,
  visit_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (organization_id, event_id)
);
create index analytics_seen_org_created_idx on azul_storefront.analytics_seen (organization_id, created_at);
create index analytics_seen_created_idx on azul_storefront.analytics_seen (created_at);

create table azul_storefront.analytics_order_sources (
  order_id uuid primary key references public.online_orders(id) on delete cascade,
  source text not null
);

alter table azul_storefront.analytics_daily enable row level security;
alter table azul_storefront.analytics_seen enable row level security;
alter table azul_storefront.analytics_order_sources enable row level security;
revoke all on azul_storefront.analytics_daily, azul_storefront.analytics_seen,
  azul_storefront.analytics_order_sources from public, anon, authenticated;

create function azul_storefront.analytics_source_is_known(p_source text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_source in ('direct', 'facebook', 'instagram', 'whatsapp', 'meta', 'search', 'other'), false);
$$;
revoke all on function azul_storefront.analytics_source_is_known(text) from public, anon, authenticated;

create function public.record_storefront_analytics(
  p_org_id uuid, p_visit_id uuid, p_source text, p_events jsonb, p_consent boolean
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_headers jsonb := coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}');
  v_agent text := coalesce(v_headers->>'user-agent', '');
  v_products jsonb;
  v_visit_count bigint;
  v_store_count bigint;
  v_available integer;
  v_day date := (now() at time zone 'Africa/Luanda')::date;
begin
  if p_consent is distinct from true or p_org_id is null or p_visit_id is null
    or not azul_storefront.analytics_source_is_known(p_source)
    or v_headers->>'origin' is distinct from 'https://azul-gestao.vercel.app'
    or v_agent = '' or v_agent ~* '(crawler|spider|[[:<:]]bot[[:>:]]|headlesschrome|facebookexternalhit)'
    or jsonb_typeof(p_events) is distinct from 'array'
    or octet_length(p_events::text) > 8000 then
    return false;
  end if;
  if jsonb_array_length(p_events) not between 1 and 20 then return false; end if;

  select product_ids into v_products from public.online_store_settings
  where organization_id = p_org_id and active;
  if not found then return false; end if;

  perform pg_advisory_xact_lock(hashtextextended('storefront-analytics:' || p_org_id::text, 0));
  select count(*), count(*) filter (where visit_id = p_visit_id) into v_store_count, v_visit_count
  from azul_storefront.analytics_seen
  where organization_id = p_org_id and created_at >= now() - interval '1 minute';
  v_available := greatest(0, least(1200 - v_store_count, 50 - v_visit_count));
  if v_available = 0 then return false; end if;

  with parsed as (
    select case when e->>'id' ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' then (e->>'id')::uuid end as id,
      e->>'kind' as kind, case when e->>'product' ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
        then (e->>'product')::uuid end as product,
      ord
    from jsonb_array_elements(p_events) with ordinality as input(e, ord)
  ), valid as (
    select * from parsed e
    where id is not null and (
      (kind = 'visit' and product is null and id = p_visit_id)
      or (kind in ('checkout_click', 'whatsapp_order') and product is null)
      or (kind in ('product_view', 'product_entry', 'catalog_click', 'add_click', 'cart_add', 'whatsapp_product')
        and v_products ? product::text and exists (
          select 1 from public.products p where p.id = e.product and p.organization_id = p_org_id))
    )
  ), candidates as (
    select id, kind, product
    from (select distinct on (id) id, kind, product, ord from valid order by id, ord) unique_events
    where not exists (
      select 1 from azul_storefront.analytics_seen s
      where s.organization_id = p_org_id and s.event_id = unique_events.id
    )
    order by ord limit v_available
  ), accepted as (
    insert into azul_storefront.analytics_seen (organization_id, event_id, visit_id)
    select p_org_id, id, p_visit_id from candidates
    on conflict do nothing returning event_id
  )
  insert into azul_storefront.analytics_daily as totals (organization_id, day, source, event_name, product_id, events)
  select p_org_id, v_day, p_source, e.kind, coalesce(e.product, '00000000-0000-0000-0000-000000000000'), count(*)
  from candidates e join accepted a on a.event_id = e.id group by 4, 5
  on conflict (organization_id, day, source, event_name, product_id)
  do update set events = totals.events + excluded.events;
  return true;
end;
$$;

-- Keep delivery validation, order idempotency and Meta attribution in the existing checkout.
create function public.submit_storefront_order_with_source(
  p_org_id uuid, p_request_id uuid, p_customer_name text, p_customer_phone text,
  p_customer_address text, p_items jsonb, p_delivery jsonb, p_attribution jsonb, p_source text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_result jsonb;
  v_new_order boolean;
begin
  if p_org_id is not null and p_request_id is not null and azul_storefront.analytics_source_is_known(p_source) then
    perform pg_advisory_xact_lock(hashtextextended(p_org_id::text || ':' || p_request_id::text, 0));
    v_new_order := not exists (select 1 from public.online_orders
      where organization_id = p_org_id and checkout_request_id = p_request_id);
  end if;
  v_result := public.submit_storefront_order(p_org_id, p_request_id, p_customer_name, p_customer_phone,
    p_customer_address, p_items, p_delivery, p_attribution);
  if v_new_order and v_result->'ok' = 'true'::jsonb then
    insert into azul_storefront.analytics_order_sources (order_id, source)
    values ((v_result->'order'->>'id')::uuid, p_source) on conflict (order_id) do nothing;
  end if;
  return v_result;
end;
$$;

create function public.get_online_storefront_analytics(
  p_org_id uuid, p_from date, p_to date, p_source text, p_sort text, p_offset integer
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_from timestamptz;
  v_until timestamptz;
  v_result jsonb;
begin
  if auth.uid() is null or not coalesce(public.is_org_owner(p_org_id), false) then
    raise exception 'Disponível para o proprietário da organização.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to)
    or p_to < p_from or p_to - p_from > 365
    or (p_source is not null and p_source <> 'unknown' and not azul_storefront.analytics_source_is_known(p_source))
    or p_sort is null or p_sort not in ('catalog_clicks', 'entries', 'views', 'cart_adds', 'whatsapp', 'orders', 'paid')
    or p_offset is null or p_offset not between 0 and 100000 then
    raise exception 'Filtros inválidos.' using errcode = '22023';
  end if;
  v_from := p_from::timestamp at time zone 'Africa/Luanda';
  v_until := (p_to + 1)::timestamp at time zone 'Africa/Luanda';

  with traffic as materialized (
    select product_id, event_name, sum(events) as events
    from azul_storefront.analytics_daily
    where organization_id = p_org_id and day between p_from and p_to
      and (p_source is null or source = p_source)
    group by product_id, event_name
  ), product_traffic as (
    select product_id,
      sum(events) filter (where event_name = 'catalog_click') as catalog_clicks,
      sum(events) filter (where event_name = 'product_entry') as entries,
      sum(events) filter (where event_name = 'product_view') as views,
      sum(events) filter (where event_name = 'cart_add') as cart_adds,
      sum(events) filter (where event_name = 'whatsapp_product') as whatsapp
    from traffic where product_id <> '00000000-0000-0000-0000-000000000000'
    group by product_id
  ), order_activity as (
    select o.id, true as ordered, false as paid from public.online_orders o
    where o.organization_id = p_org_id and o.created_at >= v_from and o.created_at < v_until
    union all
    select p.order_id, false, true from public.online_order_payments p
    where p.organization_id = p_org_id and p.paid_at >= v_from and p.paid_at < v_until
  ), order_products as (
    select i.product_id, max(i.product_name) as last_known_name,
      count(distinct a.id) filter (where a.ordered) as orders,
      count(distinct a.id) filter (where a.paid) as paid
    from order_activity a join public.online_order_items i on i.order_id = a.id
      and i.organization_id = p_org_id and i.product_id is not null
    left join azul_storefront.analytics_order_sources source on source.order_id = a.id
    where p_source is null or coalesce(source.source, 'unknown') = p_source
    group by i.product_id
  ), products as materialized (
    select coalesce(traffic.product_id, sales.product_id) as product_id,
      coalesce(nullif(d.public_name, ''), p.name, sales.last_known_name, 'Produto removido') as name,
      coalesce(traffic.catalog_clicks, 0) as catalog_clicks, coalesce(traffic.entries, 0) as entries,
      coalesce(traffic.views, 0) as views, coalesce(traffic.cart_adds, 0) as cart_adds,
      coalesce(traffic.whatsapp, 0) as whatsapp, coalesce(sales.orders, 0) as orders,
      coalesce(sales.paid, 0) as paid
    from product_traffic traffic full join order_products sales using (product_id)
    left join public.products p on p.id = coalesce(traffic.product_id, sales.product_id)
      and p.organization_id = p_org_id
    left join public.online_product_details d on d.product_id = p.id
      and d.organization_id = p.organization_id and d.active
  ), ranked as (
    select products.*, case p_sort
      when 'catalog_clicks' then catalog_clicks when 'entries' then entries when 'views' then views
      when 'cart_adds' then cart_adds when 'whatsapp' then whatsapp when 'orders' then orders
      when 'paid' then paid end as rank_value
    from products
    order by rank_value desc, name, product_id limit 25 offset p_offset
  )
  select jsonb_build_object(
    'first_event_day', (select min(day) from azul_storefront.analytics_daily where organization_id = p_org_id),
    'events', (select coalesce(jsonb_object_agg(t.event_name, t.total), '{}') from (
      select event_name, sum(events) as total from traffic group by event_name
    ) t),
    'total_products', (select count(*) from products),
    'products', (select coalesce(jsonb_agg(to_jsonb(r) - 'rank_value' order by r.rank_value desc, r.name, r.product_id), '[]') from ranked r)
  ) into v_result;
  return v_result;
end;
$$;

revoke all on function public.record_storefront_analytics(uuid,uuid,text,jsonb,boolean),
  public.submit_storefront_order_with_source(uuid,uuid,text,text,text,jsonb,jsonb,jsonb,text),
  public.get_online_storefront_analytics(uuid,date,date,text,text,integer) from public, anon, authenticated;
grant execute on function public.record_storefront_analytics(uuid,uuid,text,jsonb,boolean),
  public.submit_storefront_order_with_source(uuid,uuid,text,text,text,jsonb,jsonb,jsonb,text) to anon, authenticated;
grant execute on function public.get_online_storefront_analytics(uuid,date,date,text,text,integer) to authenticated;

do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('azul_storefront_analytics_retention', '17 * * * *',
      $job$delete from azul_storefront.analytics_seen where created_at < now() - interval '24 hours'$job$);
  end if;
end;
$$;

notify pgrst, 'reload schema';
commit;
