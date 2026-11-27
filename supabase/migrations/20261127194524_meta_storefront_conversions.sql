alter table public.online_store_settings
  add column if not exists facebook_pixel_id text;

create schema if not exists azul_meta;
revoke all on schema azul_meta from public, anon, authenticated;

create table public.online_order_payments (
  order_id uuid primary key references public.online_orders(id) on delete restrict,
  organization_id uuid not null,
  amount numeric(16,2) not null check (amount > 0),
  paid_at timestamptz not null,
  recorded_by uuid not null,
  recorded_at timestamptz not null default now()
);
alter table public.online_order_payments enable row level security;
revoke all on public.online_order_payments from public, anon, authenticated;
grant select on public.online_order_payments to authenticated;
create policy online_order_payments_by_organization on public.online_order_payments
  for select to authenticated using (public.is_org_member(organization_id));

create table azul_meta.order_attribution (
  order_id uuid primary key references public.online_orders(id) on delete cascade,
  pixel_id text not null,
  fbc text,
  fbp text,
  campaign_id text,
  adset_id text,
  ad_id text,
  recorded_at timestamptz not null default now()
);

create table azul_meta.purchase_outbox (
  order_id uuid primary key references public.online_order_payments(order_id) on delete restrict,
  available_at timestamptz not null default now(),
  lease_id uuid,
  attempts integer not null default 0,
  sent_at timestamptz,
  failure text
);
create index meta_purchase_outbox_pending on azul_meta.purchase_outbox (available_at, order_id)
  where sent_at is null;

create function public.submit_online_order_with_meta(
  p_org_id uuid, p_request_id uuid, p_customer_name text, p_customer_phone text,
  p_customer_address text, p_items jsonb, p_attribution jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
  v_order_id uuid;
  v_pixel text;
begin
  v_result := public.submit_online_order(p_org_id, p_request_id, p_customer_name,
    p_customer_phone, p_customer_address, p_items);

  if coalesce((v_result->>'ok')::boolean, false)
    and jsonb_typeof(p_attribution) = 'object'
    and p_attribution->'consent' = 'true'::jsonb then
    v_order_id := (v_result->'order'->>'id')::uuid;
    select to_jsonb(s)->>'facebook_pixel_id' into v_pixel
    from public.online_store_settings s where s.organization_id = p_org_id and s.active;
    if v_pixel ~ '^[0-9]{5,32}$' then
      insert into azul_meta.order_attribution (order_id, pixel_id, fbc, fbp, campaign_id, adset_id, ad_id)
      values (
        v_order_id, v_pixel,
        case when octet_length(p_attribution->>'fbc') <= 535 then
          substring(p_attribution->>'fbc' from '^fb\.[0-9]+\.[0-9]{13}\.[A-Za-z0-9_-]+$') end,
        substring(p_attribution->>'fbp' from '^fb\.[0-9]+\.[0-9]{13}\.[0-9]{1,32}$'),
        substring(p_attribution->>'campaign_id' from '^[0-9]{1,32}$'),
        substring(p_attribution->>'adset_id' from '^[0-9]{1,32}$'),
        substring(p_attribution->>'ad_id' from '^[0-9]{1,32}$')
      ) on conflict (order_id) do nothing;
    end if;
  end if;

  return v_result;
end;
$$;

create function public.record_online_order_payment(
  p_org_id uuid, p_order_id uuid, p_amount numeric, p_paid_at timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.online_orders%rowtype;
  v_payment public.online_order_payments%rowtype;
  v_user uuid := auth.uid();
begin
  if v_user is null or not coalesce(public.is_org_member(p_org_id), false) then
    raise exception 'Sem acesso à encomenda.' using errcode = '42501';
  end if;
  select * into v_order from public.online_orders
    where id = p_order_id and organization_id = p_org_id for update;
  if not found then
    raise exception 'Encomenda indisponível.' using errcode = '22023';
  end if;

  select * into v_payment from public.online_order_payments where order_id = p_order_id;
  if found then
    if v_payment.amount is distinct from p_amount then
      raise exception 'Esta encomenda já tem outro valor registado.' using errcode = '22023';
    end if;
    return to_jsonb(v_payment);
  end if;

  if v_order.status <> 'delivered' then
    raise exception 'Marque a encomenda como entregue antes de registar o pagamento.' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 99999999999999.99 or scale(p_amount) > 2
    or p_paid_at is null or p_paid_at < v_order.created_at or p_paid_at > now() then
    raise exception 'Verifique o valor e a hora do pagamento.' using errcode = '22023';
  end if;

  insert into public.online_order_payments(order_id, organization_id, amount, paid_at, recorded_by)
  values (p_order_id, p_org_id, p_amount, p_paid_at, v_user) returning * into v_payment;

  insert into azul_meta.purchase_outbox(order_id)
    select p_order_id from azul_meta.order_attribution where order_id = p_order_id
    on conflict (order_id) do nothing;

  return to_jsonb(v_payment);
end;
$$;

create function public.claim_meta_purchases(p_limit integer default 10, p_destinations jsonb default '{}')
returns table (order_id uuid, lease_id uuid, organization_id uuid, pixel_id text, event_time bigint, amount numeric,
  customer_phone text, fbc text, fbp text, contents jsonb, attempts integer)
language sql
security definer
set search_path = ''
as $$
  with eligible as (
    select job.order_id
    from azul_meta.purchase_outbox job
    join azul_meta.order_attribution a on a.order_id = job.order_id
    join public.online_order_payments payment on payment.order_id = job.order_id
    where job.sent_at is null and job.available_at <= now()
      and p_destinations->>payment.organization_id::text = a.pixel_id
    order by job.available_at, job.order_id
    limit least(greatest(coalesce(p_limit, 10), 1), 20)
    for update of job skip locked
  ), claimed as (
    update azul_meta.purchase_outbox job
    set lease_id = gen_random_uuid(), available_at = now() + interval '5 minutes',
      attempts = job.attempts + 1
    from eligible
    where job.order_id = eligible.order_id
    returning job.order_id, job.lease_id, job.attempts
  )
  select c.order_id, c.lease_id, pay.organization_id, a.pixel_id, floor(extract(epoch from pay.paid_at))::bigint,
    pay.amount, o.customer_phone, a.fbc, a.fbp,
    coalesce((select jsonb_agg(jsonb_build_object('id', i.product_id::text, 'quantity', i.quantity,
      'item_price', i.unit_price) order by i.id)
      from public.online_order_items i where i.order_id = c.order_id and i.product_id is not null), '[]'::jsonb),
    c.attempts
  from claimed c
  join azul_meta.order_attribution a on a.order_id = c.order_id
  join public.online_order_payments pay on pay.order_id = c.order_id
  join public.online_orders o on o.id = c.order_id;
$$;

create function public.finish_meta_purchase(p_order_id uuid, p_lease_id uuid, p_success boolean,
  p_retry boolean, p_failure text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update azul_meta.purchase_outbox job
  set sent_at = case when p_success then now() end,
    lease_id = null,
    available_at = case when p_success or not p_retry then 'infinity'::timestamptz
      else now() + make_interval(mins => least(360, power(2, least(job.attempts, 9))::integer)) end,
    failure = case when not p_success then left(p_failure, 100) end
  where job.order_id = p_order_id and job.lease_id = p_lease_id;

  if found and p_success then
    update azul_meta.order_attribution set fbc = null, fbp = null where order_id = p_order_id;
  end if;
end;
$$;

revoke all on function public.submit_online_order_with_meta(uuid,uuid,text,text,text,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.submit_online_order_with_meta(uuid,uuid,text,text,text,jsonb,jsonb) to anon, authenticated;
revoke all on function public.record_online_order_payment(uuid,uuid,numeric,timestamptz) from public, anon, authenticated;
grant execute on function public.record_online_order_payment(uuid,uuid,numeric,timestamptz) to authenticated;
revoke all on function public.claim_meta_purchases(integer,jsonb) from public, anon, authenticated;
revoke all on function public.finish_meta_purchase(uuid,uuid,boolean,boolean,text) from public, anon, authenticated;
grant execute on function public.claim_meta_purchases(integer,jsonb) to service_role;
grant execute on function public.finish_meta_purchase(uuid,uuid,boolean,boolean,text) to service_role;
