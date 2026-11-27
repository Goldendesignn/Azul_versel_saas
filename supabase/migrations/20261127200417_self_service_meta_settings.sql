create schema if not exists vault;
create extension if not exists supabase_vault with schema vault;
revoke usage on schema vault from public, anon, authenticated;
revoke all on vault.decrypted_secrets, vault.secrets from public, anon, authenticated;

create table azul_meta.store_connections (
  organization_id uuid primary key references public.online_store_settings(organization_id) on delete cascade,
  pixel_id text,
  token_id uuid unique references vault.secrets(id) on delete set null,
  test_event_code text,
  updated_at timestamptz not null default now(),
  last_sent_at timestamptz,
  last_error text,
  check (pixel_id is not null or token_id is null)
);

create function azul_meta.remove_store_token()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.token_id is not null then
    delete from vault.secrets where id = old.token_id;
  end if;
  return old;
end;
$$;

create trigger remove_meta_store_token
after delete on azul_meta.store_connections
for each row execute function azul_meta.remove_store_token();

create function azul_meta.protect_store_pixel()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') then
    if (tg_op = 'INSERT' and nullif(new.facebook_pixel_id, '') is not null)
      or (tg_op = 'UPDATE' and nullif(new.facebook_pixel_id, '') is distinct from nullif(old.facebook_pixel_id, '')) then
      raise exception 'Altere o Pixel nas definições Meta da loja.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create trigger protect_store_pixel
after insert or update on public.online_store_settings
for each row execute function azul_meta.protect_store_pixel();

create function public.get_online_meta_settings(p_org_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if auth.uid() is null or not coalesce(public.is_org_owner(p_org_id), false) then
    return jsonb_build_object('can_manage', false);
  end if;

  select jsonb_build_object(
    'can_manage', true, 'store_exists', true,
    'pixel_id', coalesce(cfg.pixel_id, s.facebook_pixel_id),
    'has_token', cfg.token_id is not null,
    'test_event_code', cfg.test_event_code,
    'last_sent_at', cfg.last_sent_at,
    'last_error', cfg.last_error
  ) into v_result
  from public.online_store_settings s
  left join azul_meta.store_connections cfg on cfg.organization_id = s.organization_id
  where s.organization_id = p_org_id;

  return coalesce(v_result, jsonb_build_object('can_manage', true, 'store_exists', false));
end;
$$;

create function public.set_online_meta_settings(
  p_org_id uuid, p_pixel_id text, p_access_token text default null, p_test_event_code text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pixel text := trim(coalesce(p_pixel_id, ''));
  v_token text := nullif(trim(coalesce(p_access_token, '')), '');
  v_test text := nullif(trim(coalesce(p_test_event_code, '')), '');
  v_old azul_meta.store_connections%rowtype;
  v_token_id uuid;
begin
  if auth.uid() is null or not coalesce(public.is_org_owner(p_org_id), false) then
    raise exception 'Sem acesso às definições Meta.' using errcode = '42501';
  end if;

  -- Serialize changes for this store, including simultaneous initial setup.
  perform 1 from public.online_store_settings where organization_id = p_org_id for update;
  if not found then
    raise exception 'Guarde a loja antes de ligar à Meta.' using errcode = '22023';
  end if;
  select * into v_old from azul_meta.store_connections where organization_id = p_org_id;

  if p_pixel_id is null then
    insert into azul_meta.store_connections (organization_id)
      values (p_org_id)
      on conflict (organization_id) do update set pixel_id = null, token_id = null,
        test_event_code = null, updated_at = clock_timestamp(), last_sent_at = null, last_error = null;
    if v_old.token_id is not null then delete from vault.secrets where id = v_old.token_id; end if;
    update public.online_store_settings set facebook_pixel_id = '' where organization_id = p_org_id;
    return public.get_online_meta_settings(p_org_id);
  end if;

  if v_pixel !~ '^[0-9]{5,32}$' or (v_test is not null and v_test !~ '^[A-Za-z0-9_-]{1,64}$')
    or (v_token is not null and (length(v_token) not between 20 and 4096 or v_token ~ '[[:space:]]')) then
    raise exception 'Verifique o Pixel, o token e o código de teste.' using errcode = '22023';
  end if;

  v_token_id := v_old.token_id;
  if v_token is null and (v_token_id is null or v_old.pixel_id is distinct from v_pixel) then
    raise exception 'Introduza o token da API de Conversões para este Pixel.' using errcode = '22023';
  end if;

  if v_token is not null then
    if v_token_id is null then
      v_token_id := vault.create_secret(v_token, 'azul_meta_token_' || p_org_id::text);
    else
      perform vault.update_secret(v_token_id, v_token);
    end if;
  end if;

  if v_token is null and v_old.test_event_code is not distinct from v_test then
    return public.get_online_meta_settings(p_org_id);
  end if;

  insert into azul_meta.store_connections (organization_id, pixel_id, token_id, test_event_code)
    values (p_org_id, v_pixel, v_token_id, v_test)
    on conflict (organization_id) do update
    set pixel_id = excluded.pixel_id, token_id = excluded.token_id, test_event_code = excluded.test_event_code,
      updated_at = clock_timestamp(), last_sent_at = null, last_error = null;

  update public.online_store_settings set facebook_pixel_id = v_pixel where organization_id = p_org_id;
  if v_token is not null then
    with retryable as (
      select job.order_id
      from azul_meta.purchase_outbox job
      join public.online_order_payments pay on pay.order_id = job.order_id
      join azul_meta.order_attribution a on a.order_id = job.order_id
      where pay.organization_id = p_org_id and a.pixel_id = v_pixel
        and job.sent_at is null and job.lease_id is null and job.failure is not null
      for update of job skip locked
    )
    update azul_meta.purchase_outbox job set available_at = now()
    from retryable where job.order_id = retryable.order_id;
  end if;

  return public.get_online_meta_settings(p_org_id);
end;
$$;

create function public.claim_configured_meta_purchases(p_limit integer, p_legacy_destinations jsonb default '{}')
returns table (order_id uuid, lease_id uuid, organization_id uuid, pixel_id text, event_time bigint,
  amount numeric, customer_phone text, fbc text, fbp text, contents jsonb, attempts integer,
  access_token text, test_event_code text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_destinations jsonb;
begin
  select coalesce(jsonb_object_agg(routes.organization_id, routes.pixel_id), '{}'::jsonb) into v_destinations
  from (
    select c.organization_id::text, c.pixel_id
    from azul_meta.store_connections c
    join public.online_store_settings s on s.organization_id = c.organization_id and s.facebook_pixel_id = c.pixel_id
    where c.token_id is not null
    union all
    select l.key, l.value
    from jsonb_each_text(p_legacy_destinations) l
    where not exists (select 1 from azul_meta.store_connections c where c.organization_id::text = l.key)
  ) routes;

  return query
  select job.*, secret.decrypted_secret, cfg.test_event_code
  from public.claim_meta_purchases(p_limit, v_destinations) job
  left join azul_meta.store_connections cfg on cfg.organization_id = job.organization_id
  left join vault.decrypted_secrets secret on secret.id = cfg.token_id;
end;
$$;

create function azul_meta.update_connection_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update azul_meta.store_connections cfg
  set last_sent_at = coalesce(new.sent_at, cfg.last_sent_at), last_error = new.failure
  from public.online_order_payments pay, azul_meta.order_attribution a
  where pay.order_id = new.order_id and a.order_id = new.order_id
    and cfg.organization_id = pay.organization_id and cfg.pixel_id = a.pixel_id
    and cfg.token_id is not null and cfg.updated_at <= old.available_at - interval '5 minutes';
  return new;
end;
$$;

create trigger update_meta_connection_status
after update on azul_meta.purchase_outbox
for each row when (old.lease_id is not null and new.lease_id is null)
execute function azul_meta.update_connection_status();

revoke all on function public.get_online_meta_settings(uuid) from public, anon, authenticated;
revoke all on function public.set_online_meta_settings(uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.get_online_meta_settings(uuid) to authenticated;
grant execute on function public.set_online_meta_settings(uuid,text,text,text) to authenticated;
revoke all on function public.claim_configured_meta_purchases(integer,jsonb) from public, anon, authenticated;
grant execute on function public.claim_configured_meta_purchases(integer,jsonb) to service_role;
