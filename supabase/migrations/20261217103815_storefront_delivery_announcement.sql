create or replace function azul_storefront.compact(p_data jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_org uuid := (p_data->'store'->>'organization_id')::uuid;
  v_preferences jsonb;
begin
  if v_org is null then
    return p_data;
  end if;

  select storefront_preferences into v_preferences
    from public.online_store_settings where organization_id = v_org and active;
  p_data := jsonb_set(p_data, '{store,storefront_preferences}', jsonb_build_object(
    'delivery_zones', case when jsonb_typeof(v_preferences->'delivery_zones') = 'array'
      then v_preferences->'delivery_zones' else '[]'::jsonb end,
    'size_guides', case when jsonb_typeof(v_preferences->'size_guides') = 'array'
      then v_preferences->'size_guides' else '[]'::jsonb end,
    'try_on_sizes_enabled', coalesce(v_preferences->'try_on_sizes_enabled' = 'true'::jsonb, false),
    'delivery_announcement', case when v_preferences->'delivery_announcement'->'enabled' = 'true'::jsonb
      then v_preferences->'delivery_announcement' end));
  p_data := jsonb_set(p_data, '{store,logo_url}', coalesce(
    to_jsonb(azul_storefront.image_reference(p_data->'store'->>'logo_url', v_org, 'logo')), 'null'));
  if jsonb_typeof(p_data->'store'->'hero_slides') = 'array' then
    p_data := jsonb_set(p_data, '{store,hero_slides}', coalesce((
      select jsonb_agg(case when slide ? 'image_url' then jsonb_set(slide, '{image_url}',
        coalesce(to_jsonb(azul_storefront.image_reference(slide->>'image_url', v_org, 'hero')), 'null'))
        else slide end order by position)
      from jsonb_array_elements(p_data->'store'->'hero_slides') with ordinality as slides(slide, position)
    ), '[]'));
  end if;
  return p_data;
end;
$$;

create or replace function public.save_online_store_configuration(p_settings jsonb, p_size_guides jsonb default null)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_settings public.online_store_settings%rowtype;
  v_result public.online_store_settings%rowtype;
  v_preferences jsonb := '{}'::jsonb;
  v_try_on_enabled jsonb := p_settings->'try_on_sizes_enabled';
  v_announcement jsonb := p_settings->'delivery_announcement';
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
    v_preferences := jsonb_build_object('size_guides', p_size_guides);
  end if;
  if v_try_on_enabled is not null then
    if jsonb_typeof(v_try_on_enabled) <> 'boolean' then
      raise exception 'Verifique a opção de prova de tamanhos na entrega.' using errcode = '22023';
    end if;
    v_preferences := v_preferences || jsonb_build_object('try_on_sizes_enabled', v_try_on_enabled);
  end if;
  if v_announcement is not null then
    if jsonb_typeof(v_announcement) is distinct from 'object'
      or jsonb_typeof(v_announcement->'messages') is distinct from 'array'
      or jsonb_typeof(v_announcement->'enabled') is distinct from 'boolean'
      or jsonb_typeof(v_announcement->'show_delivery') is distinct from 'boolean'
      or coalesce(v_announcement->>'mode','') not in ('static','scroll','fade')
      or coalesce(v_announcement->>'speed','') not in ('slow','normal','fast')
      or coalesce(v_announcement->>'background','') !~ '^(|#[0-9a-fA-F]{6})$'
      or coalesce(v_announcement->>'foreground','') !~ '^#[0-9a-fA-F]{6}$'
      or v_announcement - array['messages','enabled','show_delivery','mode','speed','background','foreground'] <> '{}'::jsonb then
      raise exception 'Verifique a configuração da faixa de avisos.' using errcode = '22023';
    end if;
    if jsonb_array_length(v_announcement->'messages') > 4
      or (v_announcement->'enabled' = 'true'::jsonb and jsonb_array_length(v_announcement->'messages') = 0)
      or exists (
        select 1 from jsonb_array_elements(v_announcement->'messages') as message(value)
        where jsonb_typeof(value) <> 'string' or length(trim(value #>> '{}')) not between 1 and 160
      ) then
      raise exception 'Use até 4 mensagens com 160 caracteres cada na faixa de avisos.' using errcode = '22023';
    end if;
    v_preferences := v_preferences || jsonb_build_object('delivery_announcement', v_announcement);
  end if;
  insert into public.online_store_settings as s (
    organization_id, active, slug, whatsapp_phone, store_name, hero_title, hero_slides, welcome_message,
    theme_color, font_family, logo_url, show_stock, product_ids, storefront_preferences
  ) values (
    v_settings.organization_id,v_settings.active,v_settings.slug,v_settings.whatsapp_phone,v_settings.store_name,
    v_settings.hero_title,v_settings.hero_slides,v_settings.welcome_message,v_settings.theme_color,v_settings.font_family,
    v_settings.logo_url,v_settings.show_stock,v_settings.product_ids,
    v_preferences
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
