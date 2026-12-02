alter table public.expenses
  add column if not exists online_cost_kind text
    check (online_cost_kind in ('ads', 'delivery', 'packaging', 'other')),
  add column if not exists online_campaign_id text
    check (online_campaign_id is null or (online_cost_kind is not distinct from 'ads'
      and online_campaign_id ~ '^[0-9]{1,32}$'));

create index if not exists expenses_online_cost_org_date_idx
  on public.expenses (organization_id, expense_date) where online_cost_kind is not null;
create index if not exists online_order_payments_org_paid_at_idx
  on public.online_order_payments (organization_id, paid_at);

create table if not exists azul_meta.storefront_activity_daily (
  organization_id uuid not null references public.online_store_settings(organization_id) on delete cascade,
  day date not null,
  product_views bigint not null default 0 check (product_views >= 0),
  cart_adds bigint not null default 0 check (cart_adds >= 0),
  primary key (organization_id, day)
);
alter table azul_meta.storefront_activity_daily enable row level security;
revoke all on azul_meta.storefront_activity_daily from public, anon, authenticated;

create or replace function azul_meta.count_storefront_activity()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into azul_meta.storefront_activity_daily as counts (organization_id, day, product_views, cart_adds)
  values (new.organization_id, (new.created_at at time zone 'Africa/Luanda')::date,
    (new.event_name = 'ViewContent')::integer, (new.event_name = 'AddToCart')::integer)
  on conflict (organization_id, day) do update set
    product_views = counts.product_views + excluded.product_views,
    cart_adds = counts.cart_adds + excluded.cart_adds;
  return new;
end;
$$;
revoke all on function azul_meta.count_storefront_activity() from public, anon, authenticated;

drop trigger if exists meta_count_storefront_activity on azul_meta.web_event_outbox;
create trigger meta_count_storefront_activity after insert on azul_meta.web_event_outbox
  for each row when (new.event_name in ('ViewContent', 'AddToCart') and new.test_event_code is null)
  execute function azul_meta.count_storefront_activity();

-- Recover any eligible events still in the short-lived queue, without storing visitor identifiers.
insert into azul_meta.storefront_activity_daily (organization_id, day, product_views, cart_adds)
select organization_id, (created_at at time zone 'Africa/Luanda')::date,
  count(*) filter (where event_name = 'ViewContent'), count(*) filter (where event_name = 'AddToCart')
from azul_meta.web_event_outbox
where event_name in ('ViewContent', 'AddToCart') and test_event_code is null
group by 1, 2
on conflict (organization_id, day) do nothing;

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
    select o.id, o.status, o.total + coalesce(o.checkout_delivery_fee, 0) as amount,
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
    'open_amount', (select coalesce(sum(amount), 0) from orders where status <> 'canceled' and not paid),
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

revoke all on function public.get_online_finance_report(uuid,date,date) from public, anon, authenticated;
grant execute on function public.get_online_finance_report(uuid,date,date) to authenticated;
notify pgrst, 'reload schema';
