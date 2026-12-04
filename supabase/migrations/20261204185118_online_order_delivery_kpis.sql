begin;

alter table public.online_orders add column shipped_at timestamptz;
alter table public.online_orders drop constraint online_orders_status_check;
alter table public.online_orders add constraint online_orders_status_check
  check (status in ('pending', 'confirmed', 'planned', 'preparing', 'shipped', 'delivered', 'refused', 'canceled'));

alter table public.deliveries drop constraint deliveries_status_check;
alter table public.deliveries add constraint deliveries_status_check
  check (status in ('pending', 'scheduled', 'ready', 'in_route', 'delivered', 'failed', 'refused', 'canceled'));

create function azul_storefront.record_order_dispatch()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.shipped_at := old.shipped_at;
    -- A driver can prepare a retry after a failed attempt without erasing the recorded dispatch.
    if old.status = 'shipped' and new.status in ('confirmed', 'planned', 'preparing') then
      new.status := old.status;
    end if;
  else
    new.shipped_at := null;
  end if;
  if new.status = 'shipped' then
    new.shipped_at := coalesce(new.shipped_at, now());
  end if;
  return new;
end;
$$;
revoke all on function azul_storefront.record_order_dispatch() from public, anon, authenticated;
create trigger record_online_order_dispatch before insert or update of status, shipped_at on public.online_orders
for each row execute function azul_storefront.record_order_dispatch();

-- Keep the online order and its customer tracking link in sync with the logistics action.
create function azul_storefront.sync_online_delivery_outcome()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
begin
  v_status := case new.status
    when 'in_route' then 'shipped' when 'delivered' then 'delivered'
    when 'refused' then 'refused' when 'canceled' then 'canceled' when 'ready' then 'preparing' end;
  if v_status is not null and new.source_type = 'online_order' and new.source_id is not null then
    update public.online_orders set status = v_status
    where id = new.source_id and organization_id = new.organization_id
      and status not in ('delivered', 'refused', 'canceled');
  elsif tg_op = 'UPDATE' and new.status = 'pending' and old.status in ('refused', 'canceled', 'delivered')
    and new.source_type = 'online_order' and new.source_id is not null then
    update public.online_orders set status = 'pending'
    where id = new.source_id and organization_id = new.organization_id and status = old.status;
  end if;
  return new;
end;
$$;
revoke all on function azul_storefront.sync_online_delivery_outcome() from public, anon, authenticated;
create trigger sync_online_delivery_outcome after insert or update of status on public.deliveries
for each row execute function azul_storefront.sync_online_delivery_outcome();

update public.online_orders o set status = 'shipped'
where o.status in ('pending', 'confirmed', 'planned', 'preparing')
  and exists (select 1 from public.deliveries d where d.organization_id = o.organization_id
    and d.source_type = 'online_order' and d.source_id = o.id and d.status = 'in_route');

create table azul_storefront.checkout_outcomes (
  organization_id uuid not null references public.online_store_settings(organization_id) on delete cascade,
  request_id uuid not null,
  started_at timestamptz not null default now(),
  registered boolean not null default false,
  primary key (organization_id, request_id)
);
create index checkout_outcomes_org_started_idx
  on azul_storefront.checkout_outcomes (organization_id, started_at);
alter table azul_storefront.checkout_outcomes enable row level security;
revoke all on azul_storefront.checkout_outcomes from public, anon, authenticated;

create or replace function public.submit_storefront_order_tracked(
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
    if not found then
      return jsonb_build_object('ok', false, 'message', 'Loja indisponível.');
    end if;
    insert into azul_storefront.checkout_outcomes (organization_id, request_id)
    values (p_org_id, p_request_id) on conflict do nothing;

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
  update azul_storefront.checkout_outcomes set registered = true
  where organization_id = p_org_id and request_id = p_request_id and not registered;

  select t.delivery_eta into v_eta from azul_storefront.order_tracking t
  where t.order_id = v_order_id and t.key_hash = v_hash;
  v_trackable := found;

  return jsonb_set(v_result, '{order}', (v_result->'order') || jsonb_build_object(
    'tracking_available', v_trackable, 'delivery_eta', v_eta));
end;
$$;

create or replace function public.get_storefront_order_status(p_tracking_key text)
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
    'scheduled_for', case when orders.status in ('confirmed', 'planned', 'preparing', 'shipped') then orders.scheduled_for end,
    'delivery_eta', case when orders.status in ('pending', 'confirmed', 'planned', 'preparing', 'shipped') then tracking.delivery_eta end
  ) into v_status
  from azul_storefront.order_tracking tracking
  join public.online_orders orders on orders.id = tracking.order_id
  left join public.online_store_settings settings on settings.organization_id = orders.organization_id
  where tracking.key_hash = sha256(decode(p_tracking_key, 'hex'));
  return v_status;
end;
$$;

create or replace function public.get_online_whatsapp_stats(p_org_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  first_day date := (now() at time zone 'Africa/Luanda')::date - 6;
  since timestamptz := first_day::timestamp at time zone 'Africa/Luanda';
begin
  if auth.uid() is null or not coalesce(public.is_org_owner(p_org_id), false) then return null; end if;
  return jsonb_build_object(
    'clicks', coalesce((select sum(clicks) from azul_meta.whatsapp_click_daily
      where organization_id = p_org_id and day >= first_day), 0),
    'confirmed', (select count(*) from public.online_orders
      where organization_id = p_org_id and created_at >= since
        and status in ('confirmed', 'planned', 'preparing', 'shipped', 'delivered')),
    'paid', (select count(*) from public.online_order_payments
      where organization_id = p_org_id and paid_at >= since)
  );
end;
$$;

create or replace function public.get_online_finance_report(p_org_id uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_since timestamptz;
  v_until timestamptz;
  v_report jsonb;
begin
  if auth.uid() is null or not coalesce(public.is_org_owner(p_org_id), false) then
    raise exception 'Relatório disponível para o proprietário da organização.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to)
    or p_to < p_from or p_to - p_from > 365 then
    raise exception 'Selecione um período válido de até 366 dias.' using errcode = '22023';
  end if;
  v_since := p_from::timestamp at time zone 'Africa/Luanda';
  v_until := (p_to + 1)::timestamp at time zone 'Africa/Luanda';

  with orders as (
    select o.id, o.status, o.shipped_at, o.total + coalesce(o.checkout_delivery_fee, 0) as amount,
      (o.created_at at time zone 'Africa/Luanda')::date as day,
      exists (select 1 from public.online_order_payments p where p.order_id = o.id and p.organization_id = p_org_id) as paid
    from public.online_orders o
    where o.organization_id = p_org_id and o.created_at >= v_since and o.created_at < v_until
  ), payments as (
    select p.order_id, p.amount, a.campaign_id,
      (p.paid_at at time zone 'Africa/Luanda')::date as day
    from public.online_order_payments p
    join public.online_orders o on o.id = p.order_id and o.organization_id = p_org_id
    left join azul_meta.order_attribution a on a.order_id = p.order_id
    where p.organization_id = p_org_id and p.paid_at >= v_since and p.paid_at < v_until
  ), costs as (
    select e.expense_date as day, e.amount, e.online_cost_kind as kind, e.online_campaign_id as campaign_id
    from public.expenses e
    where e.organization_id = p_org_id and e.online_cost_kind is not null and e.expense_date between p_from and p_to
  ), activity as (
    select day, product_views, cart_adds from azul_meta.storefront_activity_daily
    where organization_id = p_org_id and day between p_from and p_to
  ), whatsapp as (
    select day, clicks from azul_meta.whatsapp_click_daily
    where organization_id = p_org_id and day between p_from and p_to
  ), orders_by_day as (
    select day, count(*) as orders, count(*) filter (where status = 'canceled') as canceled
    from orders group by day
  ), paid_by_day as (
    select day, count(*) as paid, sum(amount) as received from payments group by day
  ), costs_by_day as (
    select day, sum(amount) as costs from costs group by day
  ), campaign_spend as (
    select campaign_id, sum(amount) as spend from costs
    where kind = 'ads' and campaign_id is not null group by campaign_id
  ), campaign_sales as (
    select campaign_id, count(*) as paid, sum(amount) as received
    from payments where campaign_id is not null group by campaign_id
  ), campaigns as (
    select campaign_id, coalesce(spend, 0) as spend, coalesce(paid, 0) as paid, coalesce(received, 0) as received
    from campaign_spend full join campaign_sales using (campaign_id)
  ), checkout as (
    select count(*) as attempts, count(*) filter (where registered) as completed
    from azul_storefront.checkout_outcomes
    where organization_id = p_org_id and started_at >= v_since and started_at < v_until
  ), top_products as (
    select name, units, subtotal from (
      select max(i.product_name) as name, sum(i.quantity) as units, sum(i.total) as subtotal
      from payments p join public.online_order_items i on i.order_id = p.order_id and i.organization_id = p_org_id
      group by i.product_id, case when i.product_id is null then i.product_name end
    ) items order by units desc, subtotal desc, name limit 8
  )
  select jsonb_build_object(
    'orders', (select count(*) from orders),
    'canceled', (select count(*) from orders where status = 'canceled'),
    'order_kpis', (select jsonb_build_object(
      'pending', count(*) filter (where status = 'pending'),
      'in_preparation', count(*) filter (where status in ('confirmed', 'planned', 'preparing')),
      'in_route', count(*) filter (where status = 'shipped'),
      'shipped', count(*) filter (where shipped_at is not null),
      'delivered', count(*) filter (where status = 'delivered'),
      'refused', count(*) filter (where status = 'refused'),
      'paid', count(*) filter (where paid),
      'attempts', (select attempts from checkout),
      'completed_attempts', (select completed from checkout)
    ) from orders),
    'open_amount', (select coalesce(sum(amount), 0) from orders where status not in ('canceled', 'refused') and not paid),
    'paid', (select count(*) from payments),
    'received', (select coalesce(sum(amount), 0) from payments),
    'costs', (select coalesce(sum(amount), 0) from costs),
    'ads_spend', (select coalesce(sum(amount), 0) from costs where kind = 'ads'),
    'costs_by_kind', (select coalesce(jsonb_object_agg(kind, amount), '{}'::jsonb)
      from (select kind, sum(amount) as amount from costs group by kind) grouped),
    'product_views', (select coalesce(sum(product_views), 0) from activity),
    'cart_adds', (select coalesce(sum(cart_adds), 0) from activity),
    'whatsapp_clicks', (select coalesce(sum(clicks), 0) from whatsapp),
    'first_activity_day', (select min(day) from azul_meta.storefront_activity_daily where organization_id = p_org_id),
    'paid_with_campaign', (select count(*) from payments where campaign_id is not null),
    'measured_spend', (select coalesce(sum(spend), 0) from campaigns where spend > 0),
    'measured_paid', (select coalesce(sum(paid), 0) from campaigns where spend > 0),
    'measured_received', (select coalesce(sum(received), 0) from campaigns where spend > 0),
    'campaigns', (select coalesce(jsonb_agg(to_jsonb(c) order by c.spend desc, c.paid desc, c.campaign_id), '[]'::jsonb)
      from (select * from campaigns order by spend desc, paid desc, campaign_id limit 100) c),
    'products', (select coalesce(jsonb_agg(to_jsonb(x) order by x.units desc, x.subtotal desc, x.name), '[]'::jsonb) from top_products x),
    'daily', (select jsonb_agg(jsonb_build_object('day', dates.day, 'orders', coalesce(orders_by_day.orders, 0),
        'canceled', coalesce(orders_by_day.canceled, 0), 'paid', coalesce(paid_by_day.paid, 0),
        'received', coalesce(paid_by_day.received, 0), 'costs', coalesce(costs_by_day.costs, 0),
        'whatsapp', coalesce(whatsapp.clicks, 0)) order by dates.day)
      from (select p_from + days.n as day from generate_series(0, p_to - p_from) days(n)) dates
      left join orders_by_day using(day) left join paid_by_day using(day)
      left join costs_by_day using(day) left join whatsapp using(day))
  ) into v_report;

  return v_report;
end;
$$;

notify pgrst, 'reload schema';
commit;
