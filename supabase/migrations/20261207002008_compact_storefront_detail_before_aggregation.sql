begin;

-- Replace embedded image data before aggregating product rows into JSON.

CREATE OR REPLACE FUNCTION azul_storefront.image_reference(p_url text, p_org uuid, p_kind text, p_product uuid DEFAULT NULL::uuid)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case when left(p_url, 64) ~* '^data:image/(jpeg|png|webp|avif);base64,' and octet_length(p_url) <= 12000000 then
    '/api/storefront-image?org=' || p_org || '&kind=' || p_kind
    || coalesce('&product=' || p_product, '') || '&v=' || md5(p_url)
    else p_url end;
$function$;

CREATE OR REPLACE FUNCTION azul_storefront.get_storefront_page(p_org_id uuid DEFAULT NULL::uuid, p_slug text DEFAULT NULL::text, p_product_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_settings public.online_store_settings%rowtype;
  v_products jsonb;
begin
  if p_org_id is not null then
    select * into v_settings from public.online_store_settings
    where organization_id = p_org_id and active;
  elsif nullif(trim(p_slug), '') is not null then
    select * into v_settings from public.online_store_settings
    where lower(slug) = lower(trim(p_slug)) and active;
  end if;

  if v_settings.organization_id is null then
    return jsonb_build_object('ok', false, 'message', 'Loja indisponível.');
  end if;

  with published_ids as (
    select distinct case when id ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      then id::uuid end as product_id
    from jsonb_array_elements_text(v_settings.product_ids) as products(id)
  ), published as (
    select p.id,
      coalesce(nullif(d.public_name, ''), p.name) as name,
      p.name as base_name,
      coalesce(nullif(d.online_category, ''), p.category) as category,
      p.category as base_category,
      prices.regular_price,
      promo.active as promo_active,
      case when promo.active then d.promo_price else prices.regular_price end as sale_price,
      d.promo_label,
      p.stock_shop, p.photo, p.code, p.variation, p.variations,
      coalesce(nullif(d.description, ''), p.description) as description,
      coalesce(d.featured, false) as online_featured
    from published_ids ids
    join public.products p on p.id = ids.product_id
      and p.organization_id = v_settings.organization_id
    left join public.online_product_details d on d.product_id = p.id
      and d.organization_id = p.organization_id and d.active
    cross join lateral (select coalesce(d.online_price, p.sale_price) as regular_price) prices
    cross join lateral (
      select coalesce(d.promo_active, false)
        and coalesce(d.promo_price, 0) > 0
        and d.promo_price < coalesce(prices.regular_price, d.promo_price + 1)
        and (d.promo_starts_at is null or d.promo_starts_at <= current_date)
        and (d.promo_ends_at is null or d.promo_ends_at >= current_date) as active
    ) promo
    where (case when promo.active then d.promo_price else prices.regular_price end) > 0
  ), requested as (
    select category from published where id = p_product_id
  ), selected as (
    select p.*, row_number() over (order by lower(p.name), p.id) as catalogue_order,
      case
        when p.id = p_product_id then 0
        when p.category = (select category from requested) then 1
        else 2
      end as detail_rank
    from published p
    where p_product_id is null or exists (select 1 from requested)
    order by detail_rank, catalogue_order
    limit (case when p_product_id is not null then 11 end)
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', p.id, 'name', p.name, 'base_name', p.base_name,
      'category', p.category, 'base_category', p.base_category,
      'sale_price', p.sale_price, 'original_sale_price', p.regular_price,
      'promo_active', p.promo_active, 'promo_label', p.promo_label,
      'stock_shop', p.stock_shop, 'code', p.code, 'description', p.description,
      'variation', p.variation, 'variations', p.variations, 'online_featured', p.online_featured,
      'photo', case when media.assets is null
        then azul_storefront.image_reference(p.photo, v_settings.organization_id, 'photo', p.id) end,
      'online_media', coalesce(media.assets, '[]'::jsonb)
    ) order by p.detail_rank, p.catalogue_order
  ), '[]'::jsonb) into v_products
  from selected p
  left join lateral (
    select jsonb_agg(jsonb_build_object(
      'url', case when m.media_type = 'image'
        then azul_storefront.image_reference(m.media_url, v_settings.organization_id, 'media', p.id)
        else m.media_url end,
      'type', m.media_type,
      'is_main', m.is_main, 'sort_order', m.sort_order) order by m.preference, m.is_main desc,
      m.sort_order, m.created_at, m.media_url) as assets
    from (
      select source.*,
        case when p.id is distinct from p_product_id and source.media_type = 'image' then 0 else 1 end as preference
      from public.online_product_media source
      where source.organization_id = v_settings.organization_id and source.product_id = p.id
        and nullif(source.media_url, '') is not null
      order by preference, source.is_main desc, source.sort_order, source.created_at, source.media_url
      limit (case when p.id is distinct from p_product_id then 1 end)
    ) m
  ) media on true;

  return jsonb_build_object(
    'ok', true,
    'store', jsonb_build_object(
      'organization_id', v_settings.organization_id, 'slug', v_settings.slug, 'active', v_settings.active,
      'whatsapp_phone', v_settings.whatsapp_phone, 'store_name', v_settings.store_name,
      'hero_title', v_settings.hero_title, 'hero_slides', v_settings.hero_slides,
      'welcome_message', v_settings.welcome_message, 'theme_color', v_settings.theme_color,
      'font_family', v_settings.font_family, 'logo_url', v_settings.logo_url, 'show_stock', v_settings.show_stock,
      'facebook_pixel_id', v_settings.facebook_pixel_id
    ),
    'products', v_products
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_storefront_page(p_org_id uuid DEFAULT NULL::uuid, p_slug text DEFAULT NULL::text, p_product_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select azul_storefront.compact(data)
  from azul_storefront.get_storefront_page(p_org_id,p_slug,p_product_id) as payload(data);
$function$;

commit;
