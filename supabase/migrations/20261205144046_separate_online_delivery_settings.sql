begin;

create function public.save_online_delivery_zones(p_org_id uuid, p_zones jsonb, p_expected_zones jsonb)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_store public.online_store_settings%rowtype;
  v_current jsonb;
  v_zone jsonb;
begin
  if auth.uid() is null or not coalesce(public.is_org_member(p_org_id),false) then
    raise exception 'Sem acesso às tarifas desta loja.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_zones) is distinct from 'array' or jsonb_typeof(p_expected_zones) is distinct from 'array' then
    raise exception 'Lista de zonas inválida.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_zones) > 40 or octet_length(p_zones::text) > 24000 then
    raise exception 'A lista de zonas excede o limite da loja.' using errcode = '22023';
  end if;
  for v_zone in select value from jsonb_array_elements(p_zones) loop
    if jsonb_typeof(v_zone) is distinct from 'object' or jsonb_typeof(v_zone->'name') is distinct from 'string'
      or length(trim(v_zone->>'name')) not between 1 and 100
      or (v_zone->>'name') <> trim(v_zone->>'name')
      or coalesce(jsonb_typeof(v_zone->'fee'),'null') not in ('null','number')
      or (v_zone ? 'municipality' and (jsonb_typeof(v_zone->'municipality') <> 'string' or length(v_zone->>'municipality') > 80))
      or (v_zone ? 'eta' and (jsonb_typeof(v_zone->'eta') <> 'string' or length(v_zone->>'eta') > 80))
      or (v_zone ? 'aliases' and jsonb_typeof(v_zone->'aliases') <> 'array') then
      raise exception 'Verifique o nome, o município e o prazo das zonas.' using errcode = '22023';
    end if;
    if jsonb_typeof(v_zone->'fee') = 'number' and (v_zone->>'fee')::numeric not between 0 and 1000000000 then
      raise exception 'Introduza uma tarifa válida.' using errcode = '22023';
    end if;
    if v_zone ? 'aliases' and (jsonb_array_length(v_zone->'aliases') > 12 or exists (
      select 1 from jsonb_array_elements(v_zone->'aliases') as alias(value)
      where jsonb_typeof(value) <> 'string' or length(trim(value #>> '{}')) not between 1 and 80
    )) then
      raise exception 'Use até 12 nomes de bairros, com até 80 caracteres cada.' using errcode = '22023';
    end if;
  end loop;
  if exists (
    select 1 from jsonb_array_elements(p_zones) with ordinality as zones(zone, n)
    cross join lateral jsonb_array_elements_text(jsonb_build_array(zone->>'name') || coalesce(zone->'aliases','[]')) as names(label)
    group by lower(regexp_replace(regexp_replace(normalize(trim(label), NFD), U&'[\0300-\036F]','','g'), '[[:space:]]+',' ','g'))
    having count(distinct n) > 1
  ) then
    raise exception 'Um bairro ou nome alternativo pertence a mais de uma zona.' using errcode = '22023';
  end if;

  insert into public.online_store_settings (organization_id) values (p_org_id) on conflict (organization_id) do nothing;
  select * into strict v_store from public.online_store_settings where organization_id = p_org_id for update;
  v_current := case when jsonb_typeof(v_store.storefront_preferences->'delivery_zones') = 'array'
    then v_store.storefront_preferences->'delivery_zones' else '[]'::jsonb end;
  if v_current <> p_zones then
    if v_current <> p_expected_zones then
      raise exception 'As tarifas mudaram noutro separador. Feche a edição e atualize a lista.' using errcode = '40001';
    end if;
    update public.online_store_settings as s
    set storefront_preferences = jsonb_set(s.storefront_preferences, '{delivery_zones}', p_zones)
    where s.organization_id = p_org_id returning * into strict v_store;
  end if;
  return jsonb_build_object('storefront_preferences',v_store.storefront_preferences,'active',v_store.active,'slug',v_store.slug);
end;
$$;

-- Save the general form and the guides together without overwriting the delivery editor's workspace.
create function public.save_online_store_configuration(p_settings jsonb, p_size_guides jsonb default null)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_settings public.online_store_settings%rowtype;
  v_result public.online_store_settings%rowtype;
begin
  if jsonb_typeof(p_settings) is distinct from 'object' then
    raise exception 'Verifique a configuração da loja.' using errcode = '22023';
  end if;
  v_settings := jsonb_populate_record(null::public.online_store_settings,p_settings);
  if auth.uid() is null or not coalesce(public.is_org_member(v_settings.organization_id),false) then
    raise exception 'Sem acesso às configurações desta loja.' using errcode = '42501';
  end if;
  if p_size_guides is not null then
    if jsonb_typeof(p_size_guides) <> 'array' then
      raise exception 'Verifique os guias de tamanhos.' using errcode = '22023';
    end if;
    if jsonb_array_length(p_size_guides) > 30 then
      raise exception 'Use no máximo 30 guias de tamanhos.' using errcode = '22023';
    end if;
  end if;
  insert into public.online_store_settings as s (
    organization_id, active, slug, whatsapp_phone, store_name, hero_title, hero_slides, welcome_message,
    theme_color, font_family, logo_url, show_stock, product_ids, storefront_preferences
  ) values (
    v_settings.organization_id,v_settings.active,v_settings.slug,v_settings.whatsapp_phone,v_settings.store_name,
    v_settings.hero_title,v_settings.hero_slides,v_settings.welcome_message,v_settings.theme_color,v_settings.font_family,
    v_settings.logo_url,v_settings.show_stock,v_settings.product_ids,
    case when p_size_guides is null then '{}'::jsonb else jsonb_build_object('size_guides',p_size_guides) end
  )
  on conflict (organization_id) do update set
    active = excluded.active, slug = excluded.slug, whatsapp_phone = excluded.whatsapp_phone,
    store_name = excluded.store_name, hero_title = excluded.hero_title, hero_slides = excluded.hero_slides,
    welcome_message = excluded.welcome_message, theme_color = excluded.theme_color, font_family = excluded.font_family,
    logo_url = excluded.logo_url, show_stock = excluded.show_stock, product_ids = excluded.product_ids,
    storefront_preferences = s.storefront_preferences || excluded.storefront_preferences
  returning s.* into v_result;
  return to_jsonb(v_result);
end;
$$;

revoke all on function public.save_online_delivery_zones(uuid,jsonb,jsonb), public.save_online_store_configuration(jsonb,jsonb)
  from public, anon, authenticated;
grant execute on function public.save_online_delivery_zones(uuid,jsonb,jsonb), public.save_online_store_configuration(jsonb,jsonb)
  to authenticated;

notify pgrst, 'reload schema';
commit;
