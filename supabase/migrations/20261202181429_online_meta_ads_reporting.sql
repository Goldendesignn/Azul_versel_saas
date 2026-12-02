begin;

create table azul_meta.ads_connections (
  organization_id uuid primary key references public.online_store_settings(organization_id) on delete cascade,
  account_id text not null check (account_id ~ '^[0-9]{5,32}$'),
  account_name text not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  timezone_name text not null,
  token_id uuid not null unique references vault.secrets(id),
  version uuid not null default gen_random_uuid(),
  report_from date,
  report_to date,
  campaigns jsonb,
  sync_started_at timestamptz,
  synced_at timestamptz
);
alter table azul_meta.ads_connections enable row level security;
revoke all on azul_meta.ads_connections from public, anon, authenticated;

create trigger remove_meta_ads_token after delete on azul_meta.ads_connections
  for each row execute function azul_meta.remove_store_token();

-- Edge Function only. The function verifies the caller's ownership before using its server credential.
create function public.set_online_meta_ads_connection(
  p_org_id uuid, p_account_id text, p_account_name text, p_currency text, p_timezone_name text, p_token text
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_token_id uuid;
begin
  perform 1 from public.online_store_settings where organization_id = p_org_id for update;
  if not found then
    raise exception 'Loja indisponível.' using errcode = '22023';
  end if;

  if p_account_id is null then
    delete from azul_meta.ads_connections where organization_id = p_org_id;
    return;
  end if;

  select token_id into v_token_id from azul_meta.ads_connections where organization_id = p_org_id;
  if v_token_id is null then
    v_token_id := vault.create_secret(p_token, 'azul_meta_ads_' || p_org_id::text);
  else
    perform vault.update_secret(v_token_id, p_token);
  end if;

  insert into azul_meta.ads_connections (organization_id, account_id, account_name, currency, timezone_name, token_id)
  values (p_org_id, p_account_id, p_account_name, p_currency, p_timezone_name, v_token_id)
  on conflict (organization_id) do update set account_id = excluded.account_id, account_name = excluded.account_name,
    currency = excluded.currency, timezone_name = excluded.timezone_name, version = excluded.version,
    report_from = null, report_to = null, campaigns = null, sync_started_at = null, synced_at = null;
end;
$$;

create function public.get_online_meta_ads_credential(p_org_id uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select jsonb_build_object('account_id', c.account_id, 'currency', c.currency, 'version', c.version,
    'token', v.decrypted_secret, 'started_at', clock_timestamp())
  from azul_meta.ads_connections c
  join vault.decrypted_secrets v on v.id = c.token_id
  where c.organization_id = p_org_id;
$$;

create function public.save_online_meta_ads_report(
  p_org_id uuid, p_version uuid, p_started_at timestamptz, p_from date, p_to date, p_campaigns jsonb
)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update azul_meta.ads_connections set report_from = p_from, report_to = p_to, campaigns = p_campaigns,
    sync_started_at = p_started_at, synced_at = clock_timestamp()
  where organization_id = p_org_id and version = p_version
    and (sync_started_at is null or sync_started_at < p_started_at);
  return found;
end;
$$;

create function public.get_online_meta_ads_report(p_org_id uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_connection azul_meta.ads_connections%rowtype;
  v_campaigns jsonb;
  v_status jsonb;
begin
  if auth.uid() is null or not coalesce(public.is_org_owner(p_org_id), false) then
    raise exception 'Disponível para o proprietário da organização.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to)
    or p_to < p_from or p_to - p_from > 365 then
    raise exception 'Selecione um período válido de até 366 dias.' using errcode = '22023';
  end if;

  select * into v_connection from azul_meta.ads_connections where organization_id = p_org_id;
  v_status := jsonb_build_object('store_exists', exists (
    select 1 from public.online_store_settings where organization_id = p_org_id
  ), 'account_id', v_connection.account_id, 'account_name', v_connection.account_name,
    'currency', v_connection.currency, 'timezone', v_connection.timezone_name);
  if v_connection.report_from is distinct from p_from or v_connection.report_to is distinct from p_to then
    return v_status;
  end if;

  with ads as (
    select * from jsonb_to_recordset(v_connection.campaigns) as campaign(
      campaign_id text, name text, spend numeric, impressions bigint, clicks bigint, link_clicks bigint
    )
  ), paid as (
    select a.campaign_id, count(*) as paid, sum(p.amount) as received
    from public.online_order_payments p
    join public.online_orders o on o.id = p.order_id and o.organization_id = p_org_id
    join azul_meta.order_attribution a on a.order_id = p.order_id
    where p.organization_id = p_org_id
      and p.paid_at >= p_from::timestamp at time zone 'Africa/Luanda'
      and p.paid_at < (p_to + 1)::timestamp at time zone 'Africa/Luanda'
      and a.campaign_id is not null
    group by a.campaign_id
  )
  select coalesce(jsonb_agg(to_jsonb(ads) || jsonb_build_object(
    'paid', coalesce(paid.paid, 0), 'received', coalesce(paid.received, 0)
  ) order by ads.spend desc, ads.campaign_id), '[]'::jsonb) into v_campaigns
  from ads left join paid using (campaign_id);

  return v_status || jsonb_build_object('synced_at', v_connection.synced_at, 'campaigns', v_campaigns);
end;
$$;

revoke all on function public.set_online_meta_ads_connection(uuid,text,text,text,text,text),
  public.get_online_meta_ads_credential(uuid), public.save_online_meta_ads_report(uuid,uuid,timestamptz,date,date,jsonb),
  public.get_online_meta_ads_report(uuid,date,date) from public, anon, authenticated;
grant execute on function public.set_online_meta_ads_connection(uuid,text,text,text,text,text),
  public.get_online_meta_ads_credential(uuid), public.save_online_meta_ads_report(uuid,uuid,timestamptz,date,date,jsonb) to service_role;
grant execute on function public.get_online_meta_ads_report(uuid,date,date) to authenticated;
notify pgrst, 'reload schema';

commit;
