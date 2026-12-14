begin;

create table azul_meta.catalogue_connections (
  organization_id uuid primary key references public.online_store_settings(organization_id) on delete cascade,
  catalogue_id text not null check (catalogue_id ~ '^[0-9]{5,32}$'),
  feed_id text not null check (feed_id ~ '^[0-9]{5,32}$'),
  token_id uuid unique references vault.secrets(id),
  requested_at timestamptz,
  upload_id text check (upload_id ~ '^[0-9]{5,32}$')
);

alter table azul_meta.catalogue_connections enable row level security;
revoke all on azul_meta.catalogue_connections from public, anon, authenticated;

create trigger remove_meta_catalogue_token after delete on azul_meta.catalogue_connections
  for each row execute function azul_meta.remove_store_token();

create function public.get_online_meta_catalogue(p_org_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not coalesce(public.is_org_owner(p_org_id), false) then
    raise exception 'Disponível para o proprietário da organização.' using errcode = '42501';
  end if;

  return (
    select jsonb_build_object(
      'slug', case when s.active then s.slug end, 'catalogue_id', c.catalogue_id,
      'feed_id', c.feed_id, 'connected', c.token_id is not null,
      'requested_at', c.requested_at, 'upload_id', c.upload_id
    )
    from public.online_store_settings s
    left join azul_meta.catalogue_connections c on c.organization_id = s.organization_id
    where s.organization_id = p_org_id
  );
end;
$$;

-- Called by the Edge Function only after it has checked the shop owner's identity.
create function public.set_online_meta_catalogue(
  p_org_id uuid, p_catalogue_id text, p_feed_id text, p_token text
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  previous azul_meta.catalogue_connections%rowtype;
  next_token uuid;
begin
  perform 1 from public.online_store_settings where organization_id = p_org_id and active for update;
  if not found then
    raise exception 'Ative e guarde a loja para ligar a fonte.' using errcode = '22023';
  end if;
  if p_feed_id is null then
    delete from azul_meta.catalogue_connections where organization_id = p_org_id;
    return;
  end if;
  select * into previous from azul_meta.catalogue_connections where organization_id = p_org_id for update;

  if p_feed_id = previous.feed_id and p_catalogue_id = previous.catalogue_id then
    next_token := previous.token_id;
  end if;
  if p_token is not null then
    if next_token is null then
      next_token := vault.create_secret(p_token);
    else
      perform vault.update_secret(next_token, p_token);
    end if;
  end if;

  insert into azul_meta.catalogue_connections (organization_id, catalogue_id, feed_id, token_id)
  values (p_org_id, p_catalogue_id, p_feed_id, next_token)
  on conflict (organization_id) do update set catalogue_id = excluded.catalogue_id, feed_id = excluded.feed_id,
    token_id = excluded.token_id,
    requested_at = case when previous.feed_id = p_feed_id then previous.requested_at end,
    upload_id = case when previous.feed_id = p_feed_id then previous.upload_id end;

  if previous.token_id is distinct from next_token then
    delete from vault.secrets where id = previous.token_id;
  end if;
end;
$$;

create function public.claim_online_meta_catalogue_sync(p_org_id uuid, p_feed_id text)
returns jsonb language sql security definer set search_path = '' as $$
  with claimed as (
    update azul_meta.catalogue_connections c
    set requested_at = statement_timestamp(), upload_id = null
    from public.online_store_settings s
    where c.organization_id = p_org_id and c.feed_id = p_feed_id
      and s.organization_id = c.organization_id and s.active
      and c.token_id is not null
      and (c.requested_at is null or c.requested_at <= statement_timestamp() - interval '45 seconds')
    returning c.feed_id, c.token_id, c.requested_at, s.slug
  )
  select jsonb_build_object('feed_id', c.feed_id, 'slug', c.slug, 'requested_at', c.requested_at, 'token', v.decrypted_secret)
  from claimed c join vault.decrypted_secrets v on v.id = c.token_id;
$$;

create function public.set_online_meta_catalogue_upload(p_org_id uuid, p_feed_id text, p_requested_at timestamptz, p_upload_id text)
returns void language sql security definer set search_path = '' as $$
  update azul_meta.catalogue_connections
  set upload_id = p_upload_id
  where organization_id = p_org_id and feed_id = p_feed_id and requested_at = p_requested_at;
$$;

revoke all on function public.get_online_meta_catalogue(uuid),
  public.set_online_meta_catalogue(uuid,text,text,text), public.claim_online_meta_catalogue_sync(uuid,text),
  public.set_online_meta_catalogue_upload(uuid,text,timestamptz,text) from public, anon, authenticated;
grant execute on function public.get_online_meta_catalogue(uuid) to authenticated;
grant execute on function public.set_online_meta_catalogue(uuid,text,text,text),
  public.claim_online_meta_catalogue_sync(uuid,text), public.set_online_meta_catalogue_upload(uuid,text,timestamptz,text) to service_role;

notify pgrst, 'reload schema';
commit;
