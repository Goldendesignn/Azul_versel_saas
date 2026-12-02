begin;

-- One current minute per shop. The basic endpoint stores no visit or event IDs.
create table azul_storefront.analytics_basic_budget (
  organization_id uuid primary key references public.online_store_settings(organization_id) on delete cascade,
  minute timestamptz not null,
  used integer not null check (used between 1 and 1200)
);
alter table azul_storefront.analytics_basic_budget enable row level security;
revoke all on azul_storefront.analytics_basic_budget from public, anon, authenticated;

create function public.record_storefront_basic_counters(p_org_id uuid, p_source text, p_events jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_headers jsonb := coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}');
  v_agent text := coalesce(v_headers->>'user-agent', '');
  v_minute timestamptz := date_trunc('minute', now());
  v_day date := (now() at time zone 'Africa/Luanda')::date;
  v_products jsonb;
  v_size integer;
begin
  if p_org_id is null
    or not (azul_storefront.analytics_source_is_known(p_source) or p_source is not distinct from 'unknown')
    or v_headers->>'origin' is distinct from 'https://azul-gestao.vercel.app'
    or v_agent = '' or v_agent ~* '(crawler|spider|[[:<:]]bot[[:>:]]|headlesschrome|facebookexternalhit)'
    or jsonb_typeof(p_events) is distinct from 'array'
    or octet_length(p_events::text) > 4000 then
    return false;
  end if;
  v_size := jsonb_array_length(p_events);
  if v_size not between 1 and 20 then return false; end if;

  select product_ids into v_products from public.online_store_settings
  where organization_id = p_org_id and active;
  if not found then return false; end if;

  insert into azul_storefront.analytics_basic_budget as budget (organization_id, minute, used)
  values (p_org_id, v_minute, v_size)
  on conflict (organization_id) do update set
    minute = excluded.minute,
    used = case when budget.minute = excluded.minute then budget.used + excluded.used else excluded.used end
  where budget.minute < excluded.minute
    or (budget.minute = excluded.minute and budget.used + excluded.used <= 1200);
  if not found then return false; end if;

  with parsed as (
    select e->>'kind' as kind,
      case when e->>'product' ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
        then (e->>'product')::uuid end as product
    from jsonb_array_elements(p_events) as input(e)
    where case when jsonb_typeof(e) = 'object' then (e - 'kind' - 'product') = '{}'::jsonb else false end
  )
  insert into azul_storefront.analytics_daily as totals (organization_id, day, source, event_name, product_id, events)
  select p_org_id, v_day, p_source, e.kind, coalesce(e.product, '00000000-0000-0000-0000-000000000000'), count(*)
  from parsed e
  where (e.kind in ('page_view', 'checkout_click', 'whatsapp_order') and e.product is null)
    or (e.kind in ('product_view', 'product_entry', 'catalog_click', 'add_click', 'cart_add', 'whatsapp_product')
      and v_products ? e.product::text and exists (
        select 1 from public.products p where p.id = e.product and p.organization_id = p_org_id))
  group by 4, 5
  on conflict (organization_id, day, source, event_name, product_id)
  do update set events = totals.events + excluded.events;
  return true;
end;
$$;

revoke all on function public.record_storefront_basic_counters(uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.record_storefront_basic_counters(uuid,text,jsonb) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
