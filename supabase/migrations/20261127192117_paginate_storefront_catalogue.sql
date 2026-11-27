create or replace function public.get_storefront_catalogue(
  p_org_id uuid default null,
  p_slug text default null,
  p_limit integer default 4,
  p_query text default '',
  p_category text default '',
  p_after_name text default null,
  p_after_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_store public.online_store_settings%rowtype;
  v_limit integer := least(greatest(coalesce(p_limit, 4), 1), 16);
  v_query text := regexp_replace(lower(normalize(trim(left(coalesce(p_query, ''), 120)), NFD)),
    U&'[\0300-\036f]', '', 'g');
  v_category text := lower(trim(coalesce(p_category, '')));
  v_categories jsonb;
  v_products jsonb;
  v_next jsonb;
begin
  if p_org_id is not null then
    select * into v_store from public.online_store_settings where active and organization_id = p_org_id;
  elsif nullif(trim(p_slug), '') is not null then
    select * into v_store from public.online_store_settings where active and lower(slug) = lower(trim(p_slug));
  end if;

  if v_store.organization_id is null then
    return jsonb_build_object('ok', false, 'message', 'Loja indisponível.');
  end if;

  with published_ids as (
    select distinct case when id ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      then id::uuid end as product_id
    from jsonb_array_elements_text(v_store.product_ids) as ids(id)
  ), published as (
    select p.id, lower(coalesce(nullif(d.public_name, ''), p.name, '')) as sort_name,
      coalesce(nullif(d.public_name, ''), p.name) as name, p.name as base_name,
      coalesce(nullif(trim(coalesce(nullif(d.online_category, ''), p.category)), ''), 'Sem categoria') as category,
      p.category as base_category, p.code, p.variation, p.variations,
      p.stock_shop, p.photo, d.promo_label,
      coalesce(nullif(d.description, ''), p.description) as description,
      prices.regular_price, promotion.active as promo_active,
      case when promotion.active then d.promo_price else prices.regular_price end as sale_price
    from published_ids ids
    join public.products p on p.id = ids.product_id and p.organization_id = v_store.organization_id
    left join public.online_product_details d on d.product_id = p.id
      and d.organization_id = p.organization_id and d.active
    cross join lateral (select coalesce(d.online_price, p.sale_price) as regular_price) prices
    cross join lateral (
      select coalesce(d.promo_active, false)
        and coalesce(d.promo_price, 0) > 0
        and d.promo_price < coalesce(prices.regular_price, d.promo_price + 1)
        and (d.promo_starts_at is null or d.promo_starts_at <= current_date)
        and (d.promo_ends_at is null or d.promo_ends_at >= current_date) as active
    ) promotion
    where (case when promotion.active then d.promo_price else prices.regular_price end) > 0
  ), page as materialized (
    select *
    from published p
    where (p_after_id is null or (p.sort_name, p.id) > (coalesce(p_after_name, ''), p_after_id))
      and (v_category = '' or lower(p.category) = v_category)
      and (v_query = '' or strpos(regexp_replace(lower(normalize(concat_ws(' ', p.name, p.base_name,
        p.category, p.base_category, p.code, p.description, p.promo_label, p.variation, p.variations::text), NFD)),
        U&'[\0300-\036f]', '', 'g'), v_query) > 0)
    order by p.sort_name, p.id
    limit v_limit + 1
  ), visible as (
    select * from page order by sort_name, id limit v_limit
  ), categories as (
    select lower(category) as key, min(category) as label, count(*) as count
    from published
    where p_after_id is null
    group by lower(category)
  )
  select
    (select coalesce(jsonb_agg(to_jsonb(c) order by c.key), '[]'::jsonb) from categories c),
    (select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'category', p.category, 'code', p.code,
      'sale_price', p.sale_price, 'original_sale_price', p.regular_price,
      'promo_active', p.promo_active, 'promo_label', p.promo_label, 'stock_shop', p.stock_shop,
      'variation', p.variation, 'variations', p.variations,
      'photo', case when preview.media_url is null then p.photo end,
      'online_media', case when preview.media_url is not null then
        jsonb_build_array(jsonb_build_object('url', preview.media_url, 'type', preview.media_type))
        else '[]'::jsonb end
    ) order by p.sort_name, p.id), '[]'::jsonb)
    from visible p
    left join lateral (
      select m.media_url, m.media_type
      from public.online_product_media m
      where m.organization_id = v_store.organization_id and m.product_id = p.id
        and nullif(m.media_url, '') is not null
      order by (m.media_type = 'image') desc, m.is_main desc, m.sort_order, m.created_at, m.media_url
      limit 1
    ) preview on true),
    (select jsonb_build_object('name', sort_name, 'id', id)
     from visible where (select count(*) from page) > v_limit
     order by sort_name desc, id desc limit 1)
  into v_categories, v_products, v_next;

  return jsonb_build_object('ok', true, 'products', v_products, 'next_cursor', v_next)
    || case when p_after_id is null then jsonb_build_object(
      'categories', v_categories,
      'store', jsonb_build_object(
        'organization_id', v_store.organization_id, 'slug', v_store.slug, 'active', v_store.active,
        'whatsapp_phone', v_store.whatsapp_phone, 'store_name', v_store.store_name,
        'hero_title', v_store.hero_title, 'hero_slides', v_store.hero_slides,
        'welcome_message', v_store.welcome_message, 'theme_color', v_store.theme_color,
        'font_family', v_store.font_family, 'logo_url', v_store.logo_url, 'show_stock', v_store.show_stock,
        'facebook_pixel_id', to_jsonb(v_store)->'facebook_pixel_id'
      )
    ) else '{}'::jsonb end;
end;
$$;

revoke all on function public.get_storefront_catalogue(uuid, text, integer, text, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.get_storefront_catalogue(uuid, text, integer, text, text, text, uuid)
  to anon, authenticated;
