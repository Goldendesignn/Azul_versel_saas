create table azul_meta.web_event_outbox (
  organization_id uuid not null references azul_meta.store_connections(organization_id) on delete cascade,
  event_id uuid not null,
  session_id uuid not null,
  pixel_id text not null,
  event_name text not null check (event_name in ('PageView', 'ViewContent', 'AddToCart')),
  event_source_url text not null,
  user_data jsonb not null,
  custom_data jsonb not null,
  test_event_code text,
  created_at timestamptz not null default now(),
  available_at timestamptz not null default now(),
  lease_id uuid,
  attempts integer not null default 0,
  sent_at timestamptz,
  failure text,
  primary key (organization_id, event_id)
);

create index meta_web_event_rate on azul_meta.web_event_outbox (organization_id, created_at);
create index meta_web_event_pending on azul_meta.web_event_outbox (available_at, created_at)
  where sent_at is null;
create index meta_web_event_retention on azul_meta.web_event_outbox (created_at);

create function public.enqueue_meta_web_event(
  p_org_id uuid, p_event_id uuid, p_session_id uuid, p_event_name text, p_consent boolean,
  p_product_id uuid default null, p_quantity integer default null, p_value numeric default null,
  p_fbc text default null, p_fbp text default null, p_on_product boolean default false
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  headers jsonb := coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}'::jsonb);
  agent text := left(headers->>'user-agent', 512);
  cfg azul_meta.store_connections%rowtype;
  source_url text;
  custom jsonb := '{}'::jsonb;
  session_events bigint;
  store_events bigint;
begin
  if p_consent is distinct from true
    or headers->>'origin' is distinct from 'https://azul-gestao.vercel.app'
    or nullif(agent, '') is null or p_event_id is null or p_session_id is null
    or p_event_name is null or p_event_name not in ('PageView', 'ViewContent', 'AddToCart')
    or (p_event_name <> 'PageView' and p_product_id is null) then
    return false;
  end if;

  select c.* into cfg
  from azul_meta.store_connections c
  join public.online_store_settings store on store.organization_id = c.organization_id
  where c.organization_id = p_org_id and c.token_id is not null
    and store.active and store.facebook_pixel_id = c.pixel_id
    and (p_product_id is null or store.product_ids ? p_product_id::text);
  if not found then return false; end if;

  source_url := 'https://azul-gestao.vercel.app/' ||
    case when p_product_id is null or p_on_product is distinct from true then 'loja.html?org=' || p_org_id::text
    else 'produto.html?org=' || p_org_id::text || '&produto=' || p_product_id::text end;

  if p_event_name <> 'PageView' then
    custom := jsonb_build_object(
      'content_type', 'product', 'content_ids', jsonb_build_array(p_product_id::text),
      'num_items', least(greatest(coalesce(p_quantity, 1), 1), 100), 'currency', 'AOA'
    );
    if p_value between 0 and 1000000000 then
      custom := custom || jsonb_build_object('value', round(p_value, 2));
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('meta-web:' || p_org_id::text, 0));
  select count(*), count(*) filter (where session_id = p_session_id)
  into store_events, session_events
  from azul_meta.web_event_outbox where organization_id = p_org_id
    and created_at >= now() - interval '1 minute';
  if store_events >= 600 or session_events >= 30 then return false; end if;

  insert into azul_meta.web_event_outbox (
    organization_id, event_id, session_id, pixel_id, event_name, event_source_url,
    user_data, custom_data, test_event_code
  ) values (
    p_org_id, p_event_id, p_session_id, cfg.pixel_id, p_event_name, source_url,
    jsonb_strip_nulls(jsonb_build_object(
      'client_user_agent', agent,
      'external_id', jsonb_build_array(encode(sha256(convert_to(p_org_id::text || ':' || p_session_id::text, 'UTF8')), 'hex')),
      'fbc', case when octet_length(p_fbc) <= 535 and p_fbc ~ '^fb\.[0-9]+\.[0-9]{13}\.[A-Za-z0-9_-]+$' then p_fbc end,
      'fbp', case when octet_length(p_fbp) <= 64 and p_fbp ~ '^fb\.[0-9]+\.[0-9]{13}\.[0-9]{1,32}$' then p_fbp end
    )), custom, cfg.test_event_code
  ) on conflict (organization_id, event_id) do nothing;
  return true;
end;
$$;

create function public.claim_meta_web_events(p_limit integer)
returns table (
  organization_id uuid, event_id uuid, lease_id uuid, pixel_id text, event_name text, event_time bigint,
  event_source_url text, user_data jsonb, custom_data jsonb, test_event_code text, access_token text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from azul_meta.web_event_outbox where created_at < now() - interval '1 day';
  return query
  with eligible as (
    select job.organization_id, job.event_id
    from azul_meta.web_event_outbox job
    join azul_meta.store_connections cfg on cfg.organization_id = job.organization_id
      and cfg.pixel_id = job.pixel_id and cfg.token_id is not null
    join public.online_store_settings s on s.organization_id = cfg.organization_id
      and s.active and s.facebook_pixel_id = cfg.pixel_id
    where job.sent_at is null and job.available_at <= now()
    order by job.available_at, job.created_at
    limit least(greatest(coalesce(p_limit, 20), 1), 60)
    for update of job skip locked
  ), leased as (
    update azul_meta.web_event_outbox job
    set lease_id = gen_random_uuid(), available_at = now() + interval '5 minutes', attempts = job.attempts + 1
    from eligible e
    where job.organization_id = e.organization_id and job.event_id = e.event_id
    returning job.*
  )
  select j.organization_id, j.event_id, j.lease_id, j.pixel_id, j.event_name,
    floor(extract(epoch from j.created_at))::bigint, j.event_source_url, j.user_data, j.custom_data,
    j.test_event_code, v.decrypted_secret
  from leased j join azul_meta.store_connections c on c.organization_id = j.organization_id and c.pixel_id = j.pixel_id
  join vault.decrypted_secrets v on v.id = c.token_id;
end;
$$;

create function public.finish_meta_web_event(p_org_id uuid, p_event_id uuid, p_lease_id uuid,
  p_success boolean, p_retry boolean, p_failure text default null)
returns void
language sql
security definer
set search_path = ''
as $$
  update azul_meta.web_event_outbox j
  set lease_id = null, sent_at = case when p_success then now() end,
    user_data = case when p_success or not p_retry then '{}'::jsonb else j.user_data end,
    available_at = case when p_success or not p_retry then 'infinity'::timestamptz
      else now() + make_interval(mins => least(60, power(2, least(j.attempts, 6))::integer)) end,
    failure = case when not p_success then left(p_failure, 100) end
  where j.organization_id = p_org_id and j.event_id = p_event_id and j.lease_id = p_lease_id;
$$;

revoke all on function public.enqueue_meta_web_event(uuid,uuid,uuid,text,boolean,uuid,integer,numeric,text,text,boolean) from public, anon, authenticated;
grant execute on function public.enqueue_meta_web_event(uuid,uuid,uuid,text,boolean,uuid,integer,numeric,text,text,boolean) to anon, authenticated;
revoke all on function public.claim_meta_web_events(integer) from public, anon, authenticated;
revoke all on function public.finish_meta_web_event(uuid,uuid,uuid,boolean,boolean,text) from public, anon, authenticated;
grant execute on function public.claim_meta_web_events(integer) to service_role;
grant execute on function public.finish_meta_web_event(uuid,uuid,uuid,boolean,boolean,text) to service_role;
