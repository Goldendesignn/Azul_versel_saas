create schema if not exists azul_storefront;
revoke all on schema azul_storefront from public, anon, authenticated;

alter function public.get_storefront_catalogue(uuid,text,integer,text,text,text,uuid) set schema azul_storefront;
alter function public.get_storefront_page(uuid,text,uuid) set schema azul_storefront;
revoke all on function azul_storefront.get_storefront_catalogue(uuid,text,integer,text,text,text,uuid) from public, anon, authenticated;
revoke all on function azul_storefront.get_storefront_page(uuid,text,uuid) from public, anon, authenticated;

create function azul_storefront.image_reference(p_url text, p_org uuid, p_kind text, p_product uuid default null)
returns text language sql immutable set search_path = '' as $$
  select case when p_url ~* '^data:image/(jpeg|png|webp|avif);base64,' and octet_length(p_url) <= 12000000 then
    '/api/storefront-image?org=' || p_org || '&kind=' || p_kind
    || coalesce('&product=' || p_product, '') || '&v=' || md5(p_url)
    else p_url end;
$$;

create function azul_storefront.compact(p_data jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_org uuid := (p_data->'store'->>'organization_id')::uuid;
begin
  if v_org is not null then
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
  end if;
  return p_data;
end;
$$;

create function azul_storefront.compact_products(p_data jsonb, p_org uuid)
returns jsonb language sql stable set search_path = '' as $$
  select case when p_org is null or jsonb_typeof(p_data->'products') is distinct from 'array' then p_data
  else jsonb_set(p_data, '{products}', coalesce((
    select jsonb_agg(
      jsonb_set(jsonb_set(product, '{photo}', coalesce(to_jsonb(azul_storefront.image_reference(
        product->>'photo', p_org, 'photo', (product->>'id')::uuid)), 'null')),
        '{online_media}', coalesce((
          select jsonb_agg(case when media->>'type' = 'image' then jsonb_set(media, '{url}',
            coalesce(to_jsonb(azul_storefront.image_reference(
              media->>'url', p_org, 'media', (product->>'id')::uuid)), 'null')) else media end order by media_position)
          from jsonb_array_elements(product->'online_media') with ordinality as assets(media, media_position)
        ), '[]')) order by position)
    from jsonb_array_elements(p_data->'products') with ordinality as products(product, position)
  ), '[]')) end;
$$;

create function public.get_storefront_catalogue(
  p_org_id uuid default null, p_slug text default null, p_limit integer default 4,
  p_query text default '', p_category text default '', p_after_name text default null, p_after_id uuid default null
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_data jsonb := azul_storefront.get_storefront_catalogue(p_org_id,p_slug,p_limit,p_query,p_category,p_after_name,p_after_id);
  v_org uuid := coalesce((v_data->'store'->>'organization_id')::uuid, p_org_id);
begin
  if v_org is null and v_data->'ok' = 'true'::jsonb then
    select s.organization_id into v_org from public.online_store_settings s
    where s.active and lower(s.slug) = lower(trim(p_slug));
  end if;
  return azul_storefront.compact_products(azul_storefront.compact(v_data), v_org);
end;
$$;

create function public.get_storefront_page(p_org_id uuid default null, p_slug text default null, p_product_id uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select azul_storefront.compact_products(azul_storefront.compact(data), (data->'store'->>'organization_id')::uuid)
  from azul_storefront.get_storefront_page(p_org_id,p_slug,p_product_id) as payload(data);
$$;

create function public.get_storefront_image(p_org_id uuid, p_kind text, p_version text, p_product_id uuid default null)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_store public.online_store_settings%rowtype;
  v_image text;
begin
  if p_version is null or p_version !~ '^[0-9a-f]{32}$' then return null; end if;
  select * into v_store from public.online_store_settings where organization_id = p_org_id and active;
  if not found then return null; end if;

  if p_kind = 'logo' and p_product_id is null then
    v_image := v_store.logo_url;
  elsif p_kind = 'hero' and p_product_id is null then
    select slide->>'image_url' into v_image from jsonb_array_elements(coalesce(v_store.hero_slides, '[]')) slide
    where md5(slide->>'image_url') = p_version limit 1;
  elsif p_kind in ('photo', 'media') and p_product_id is not null
    and exists (select 1 from jsonb_array_elements_text(v_store.product_ids) id where lower(id) = p_product_id::text) then
    -- Use the same publication and effective-price rules as the public catalogue.
    select case when p_kind = 'photo' then p.photo else (
      select m.media_url from public.online_product_media m
      where m.organization_id = p_org_id and m.product_id = p_product_id and m.media_type = 'image'
        and md5(m.media_url) = p_version limit 1
    ) end into v_image
    from public.products p
    left join public.online_product_details d on d.product_id = p.id and d.organization_id = p.organization_id and d.active
    cross join lateral (select coalesce(d.online_price, p.sale_price) as regular_price) price
    where p.id = p_product_id and p.organization_id = p_org_id
      and (p_kind <> 'photo' or not exists (
        select 1 from public.online_product_media m where m.organization_id = p_org_id
          and m.product_id = p_product_id and nullif(m.media_url, '') is not null
      ))
      and (case when coalesce(d.promo_active, false) and d.promo_price > 0
        and d.promo_price < coalesce(price.regular_price, d.promo_price + 1)
        and (d.promo_starts_at is null or d.promo_starts_at <= current_date)
        and (d.promo_ends_at is null or d.promo_ends_at >= current_date)
      then d.promo_price else price.regular_price end) > 0;
  end if;

  if md5(v_image) = p_version and v_image ~* '^data:image/(jpeg|png|webp|avif);base64,'
    and octet_length(v_image) <= 12000000 then
    return v_image;
  end if;
  return null;
end;
$$;

revoke all on function public.get_storefront_catalogue(uuid,text,integer,text,text,text,uuid) from public, anon, authenticated;
revoke all on function public.get_storefront_page(uuid,text,uuid) from public, anon, authenticated;
revoke all on function public.get_storefront_image(uuid,text,text,uuid) from public, anon, authenticated;
grant execute on function public.get_storefront_catalogue(uuid,text,integer,text,text,text,uuid) to anon, authenticated;
grant execute on function public.get_storefront_page(uuid,text,uuid) to anon, authenticated;
grant execute on function public.get_storefront_image(uuid,text,text,uuid) to anon, authenticated;
notify pgrst, 'reload schema';
