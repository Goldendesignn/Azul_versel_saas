begin;

-- Lists expose one cover per product. The full gallery is read only in the editor.
create view public.inventory_online_media_previews with (security_invoker = true) as
select distinct on (m.organization_id, m.product_id)
  m.organization_id, m.product_id, m.id, m.media_type,
  count(*) over (partition by m.organization_id, m.product_id) as media_count,
  case when octet_length(m.media_url) <= 4096 then m.media_url end as media_url,
  case when octet_length(m.media_url) > 4096 then octet_length(m.media_url) end as deferred_photo_bytes
from public.online_product_media m
where nullif(m.media_url, '') is not null
order by m.organization_id, m.product_id, (m.media_type = 'image') desc,
  m.is_main desc, m.sort_order, m.created_at, m.id;

revoke all on public.inventory_online_media_previews from public, anon, authenticated;
grant select on public.inventory_online_media_previews to authenticated;

create function public.save_online_product_presentation(
  p_org uuid, p_product uuid, p_details jsonb, p_media jsonb default null
)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  input public.online_product_details;
  saved public.online_product_details;
begin
  if auth.uid() is null or not coalesce(public.is_org_member(p_org), false)
    or not exists (select 1 from public.products p where p.organization_id = p_org and p.id = p_product) then
    raise exception 'Produto indisponível nesta empresa.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_details) is distinct from 'object'
     or (p_media is not null and jsonb_typeof(p_media) <> 'array') then
    raise exception 'Verifique os dados do produto.' using errcode = '22023';
  end if;
  if p_media is not null and jsonb_array_length(p_media) > 12 then
    raise exception 'Use no máximo 12 fotos ou vídeos por produto.' using errcode = '22023';
  end if;
  input := jsonb_populate_record(null::public.online_product_details, p_details);
  insert into public.online_product_details (
    organization_id, product_id, public_name, online_price, online_category, description,
    description_parts, featured, promo_active, promo_price, promo_label, promo_starts_at,
    promo_ends_at, active, user_name
  ) values (
    p_org, p_product, input.public_name, input.online_price, input.online_category, input.description,
    input.description_parts, coalesce(input.featured, false), coalesce(input.promo_active, false),
    input.promo_price, input.promo_label, input.promo_starts_at, input.promo_ends_at, true, input.user_name
  )
  on conflict (organization_id, product_id) do update set
    public_name = excluded.public_name, online_price = excluded.online_price,
    online_category = excluded.online_category, description = excluded.description,
    description_parts = excluded.description_parts, featured = excluded.featured,
    promo_active = excluded.promo_active, promo_price = excluded.promo_price,
    promo_label = excluded.promo_label, promo_starts_at = excluded.promo_starts_at,
    promo_ends_at = excluded.promo_ends_at, active = true, user_name = excluded.user_name
  returning * into saved;

  if p_media is not null then
    delete from public.online_product_media where organization_id = p_org and product_id = p_product;
    insert into public.online_product_media (
      organization_id, product_id, media_url, media_type, sort_order, is_main, user_name
    )
    select p_org, p_product, nullif(btrim(media->>'media_url'), ''), media->>'media_type',
      position - 1, position = 1, input.user_name
    from jsonb_array_elements(p_media) with ordinality as items(media, position);
  end if;

  return jsonb_build_object('details', to_jsonb(saved),
    'preview', (select to_jsonb(m) from public.inventory_online_media_previews m
      where m.organization_id = p_org and m.product_id = p_product));
end;
$$;

revoke all on function public.save_online_product_presentation(uuid,uuid,jsonb,jsonb)
from public, anon, authenticated;
grant execute on function public.save_online_product_presentation(uuid,uuid,jsonb,jsonb) to authenticated;

-- Keep image values out of product selection, sorting and price calculations.
create function azul_storefront.published_items(p_org uuid, p_ids jsonb, p_only_ids uuid[] default null)
returns table (
  id uuid, name text, base_name text, category text, base_category text, code text,
  variation text, variations jsonb, stock_shop numeric, description text,
  regular_price numeric, sale_price numeric, promo_active boolean, promo_label text, online_featured boolean
)
language sql stable set search_path = '' as $$
  with ids as (
    select distinct case when entry ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      then entry::uuid end as id
    from jsonb_array_elements_text(case when jsonb_typeof(p_ids) = 'array' then p_ids else '[]' end) input(entry)
  )
  select p.id, coalesce(nullif(d.public_name, ''), p.name), p.name,
    coalesce(nullif(d.online_category, ''), p.category), p.category, p.code,
    p.variation, p.variations, p.stock_shop,
    coalesce(nullif(d.description, ''), p.description),
    prices.regular_price, chosen.sale_price, promo.active, d.promo_label, coalesce(d.featured, false)
  from ids join public.products p on p.id = ids.id and p.organization_id = p_org
  left join public.online_product_details d on d.organization_id = p_org and d.product_id = p.id and d.active
  cross join lateral (select coalesce(d.online_price, p.sale_price) as regular_price) prices
  cross join lateral (
    select coalesce(d.promo_active, false)
      and coalesce(d.promo_price, 0) > 0
      and d.promo_price < coalesce(prices.regular_price, d.promo_price + 1)
      and (d.promo_starts_at is null or d.promo_starts_at <= current_date)
      and (d.promo_ends_at is null or d.promo_ends_at >= current_date) as active
  ) promo
  cross join lateral (
    select case when promo.active then d.promo_price else prices.regular_price end as sale_price
  ) chosen
  where chosen.sale_price > 0 and (p_only_ids is null or p.id = any(p_only_ids));
$$;

create function azul_storefront.product_cover(p_org uuid, p_product uuid)
returns table (photo text, online_media jsonb)
language sql stable set search_path = '' as $$
  select case when m.media_url is null then azul_storefront.image_reference(p.photo, p_org, 'photo', p_product) end,
    case when m.media_url is not null then jsonb_build_array(jsonb_build_object(
      'url', case when m.media_type = 'image'
        then azul_storefront.image_reference(m.media_url, p_org, 'media', p_product) else m.media_url end,
      'type', m.media_type, 'is_main', m.is_main, 'sort_order', m.sort_order
    )) else '[]' end
  from public.products p
  left join lateral (
    select a.media_url, a.media_type, a.is_main, a.sort_order
    from public.online_product_media a
    where a.organization_id = p_org and a.product_id = p_product and nullif(a.media_url, '') is not null
    order by (a.media_type = 'image') desc, a.is_main desc, a.sort_order, a.created_at, a.media_url, a.id
    limit 1
  ) m on true
  where p.organization_id = p_org and p.id = p_product;
$$;

create function azul_storefront.checkout_items(p_org uuid, p_items jsonb)
returns jsonb language sql stable set search_path = '' as $$
  with requested as (
    select coalesce(array_agg(distinct case
      when (line->>'product_id') ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        then (line->>'product_id')::uuid end), '{}'::uuid[]) as ids
    from jsonb_array_elements(p_items) as items(line)
  )
  select coalesce((
    select jsonb_build_object('ok', true,
      'store', jsonb_build_object('whatsapp_phone', s.whatsapp_phone, 'welcome_message', s.welcome_message),
      'products', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'code', p.code, 'stock_shop', p.stock_shop,
        'sale_price', p.sale_price, 'variation', p.variation, 'variations', p.variations
      )) from azul_storefront.published_items(p_org, s.product_ids, requested.ids) p), '[]'))
    from public.online_store_settings s cross join requested
    where s.organization_id = p_org and s.active
  ), jsonb_build_object('ok', false));
$$;

revoke all on function azul_storefront.published_items(uuid,jsonb,uuid[]),
  azul_storefront.product_cover(uuid,uuid), azul_storefront.checkout_items(uuid,jsonb)
from public, anon, authenticated;

CREATE OR REPLACE FUNCTION azul_storefront.get_storefront_catalogue(p_org_id uuid DEFAULT NULL::uuid, p_slug text DEFAULT NULL::text, p_limit integer DEFAULT 4, p_query text DEFAULT ''::text, p_category text DEFAULT ''::text, p_after_name text DEFAULT NULL::text, p_after_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  with published as materialized (
    select p.*, lower(coalesce(p.name, '')) as sort_name,
      coalesce(nullif(trim(p.category), ''), 'Sem categoria') as catalogue_category
    from azul_storefront.published_items(v_store.organization_id, v_store.product_ids) p
  ), page as materialized (
    select *
    from published p
    where (p_after_id is null or (p.sort_name, p.id) > (coalesce(p_after_name, ''), p_after_id))
      and (v_category = '' or lower(p.catalogue_category) = v_category)
      and (v_query = '' or strpos(regexp_replace(lower(normalize(concat_ws(' ', p.name, p.base_name,
        p.catalogue_category, p.base_category, p.code, p.description, p.promo_label, p.variation, p.variations::text), NFD)),
        U&'[\0300-\036f]', '', 'g'), v_query) > 0)
    order by p.sort_name, p.id
    limit v_limit + 1
  ), visible as (
    select * from page order by sort_name, id limit v_limit
  ), categories as (
    select lower(catalogue_category) as key, min(catalogue_category) as label, count(*) as count
    from published
    where p_after_id is null
    group by lower(catalogue_category)
  )
  select
    (select coalesce(jsonb_agg(to_jsonb(c) order by c.key), '[]'::jsonb) from categories c),
    (select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'category', p.catalogue_category, 'code', p.code,
      'sale_price', p.sale_price, 'original_sale_price', p.regular_price,
      'promo_active', p.promo_active, 'promo_label', p.promo_label, 'stock_shop', p.stock_shop,
      'variation', p.variation, 'variations', p.variations,
      'photo', cover.photo, 'online_media', cover.online_media
    ) order by p.sort_name, p.id), '[]'::jsonb)
    from visible p
    cross join lateral azul_storefront.product_cover(v_store.organization_id, p.id) cover),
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
        'facebook_pixel_id', v_store.facebook_pixel_id
      )
    ) else '{}'::jsonb end;
end;
$function$;

create or replace function public.get_storefront_catalogue(
  p_org_id uuid default null, p_slug text default null, p_limit integer default 4,
  p_query text default '', p_category text default '', p_after_name text default null, p_after_id uuid default null
)
returns jsonb language sql stable security definer set search_path = '' as $$
  select azul_storefront.compact(azul_storefront.get_storefront_catalogue(
    p_org_id, p_slug, p_limit, p_query, p_category, p_after_name, p_after_id
  ));
$$;

create or replace function public.get_storefront_campaign_products(p_org_id uuid, p_campaign uuid, p_offset integer default 0)
returns jsonb language sql stable security definer set search_path = '' as $$
  with selected as (
    select c.rules, s.product_ids from azul_storefront.campaigns c
    join public.online_store_settings s on s.organization_id = c.organization_id and s.active
    where c.organization_id = p_org_id and c.id = p_campaign and c.enabled and c.kind in ('sale','flash','bundle')
      and (c.starts_at is null or c.starts_at <= now()) and (c.ends_at is null or c.ends_at > now())
  ), page as materialized (
    select p.* from selected
    cross join lateral azul_storefront.published_items(p_org_id, selected.product_ids) p
    where azul_storefront.campaign_matches(selected.rules, p.id::text, p.category)
      and coalesce(p.stock_shop, 0) > 0
    order by lower(p.name), p.id offset least(greatest(coalesce(p_offset,0),0),10000) limit 25
  )
  select jsonb_build_object('ok', exists(select 1 from selected), 'products', coalesce((
    select jsonb_agg((to_jsonb(p) - 'regular_price') || to_jsonb(cover)
      || jsonb_build_object('original_sale_price', p.regular_price) order by lower(p.name), p.id)
    from page p cross join lateral azul_storefront.product_cover(p_org_id, p.id) cover
  ), '[]'));
$$;

CREATE OR REPLACE FUNCTION public.submit_online_order(p_org_id uuid, p_request_id uuid, p_customer_name text, p_customer_phone text, p_customer_address text, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_store jsonb;
  v_order public.online_orders%rowtype;
  v_line jsonb;
  v_product jsonb;
  v_options jsonb;
  v_variation text;
  v_choice text;
  v_id uuid;
  v_quantity integer;
  v_stock numeric;
  v_price numeric;
  v_total numeric := 0;
  v_lines jsonb := '[]';
  v_changes jsonb := '[]';
  v_quantities jsonb;
  v_message text;
  v_name text := trim(coalesce(p_customer_name, ''));
  v_phone text := trim(coalesce(p_customer_phone, ''));
  v_address text := trim(coalesce(p_customer_address, ''));
begin
  if p_org_id is null or p_request_id is null
    or length(v_name) not between 1 and 120
    or regexp_replace(v_phone, '[^0-9]', '', 'g') !~ '^[0-9]{8,15}$'
    or v_phone !~ '^[+0-9 ().-]{8,32}$'
    or length(v_address) not between 1 and 500 then
    return jsonb_build_object('ok', false, 'message', 'Verifique os dados de entrega.');
  end if;

  if jsonb_typeof(p_items) is distinct from 'array' then
    return jsonb_build_object('ok', false, 'message', 'Carrinho inválido.');
  end if;
  if jsonb_array_length(p_items) not between 1 and 100 then
    return jsonb_build_object('ok', false, 'message', 'O carrinho deve conter entre 1 e 100 linhas.');
  end if;

  -- Serialize retries of the same request without blocking other orders.
  perform pg_advisory_xact_lock(hashtextextended(p_org_id::text || ':' || p_request_id::text, 0));
  select * into v_order from public.online_orders
  where organization_id = p_org_id and checkout_request_id = p_request_id;

  if found then
    if v_order.checkout_items is distinct from p_items
      or v_order.customer_name is distinct from v_name
      or v_order.customer_phone is distinct from v_phone
      or v_order.customer_address is distinct from v_address then
      return jsonb_build_object('ok', false, 'message', 'O carrinho foi alterado. Volte a confirmar o pedido.');
    end if;

    return jsonb_build_object('ok', true, 'order', jsonb_build_object(
      'id', v_order.id, 'order_number', v_order.order_number, 'total', v_order.total,
      'whatsapp_message', v_order.whatsapp_message
    ));
  end if;

  -- Resolve publication and current prices for the submitted product IDs.
  v_store := azul_storefront.checkout_items(p_org_id, p_items);
  if coalesce((v_store->>'ok')::boolean, false) = false then
    return jsonb_build_object('ok', false, 'message', 'Loja indisponível.');
  end if;
  if regexp_replace(coalesce(v_store->'store'->>'whatsapp_phone', ''), '[^0-9]', '', 'g') !~ '^[0-9]{8,15}$' then
    return jsonb_build_object('ok', false, 'message', 'Número WhatsApp da loja indisponível.');
  end if;

  for v_line in select value from jsonb_array_elements(p_items) loop
    if coalesce(v_line->>'product_id', '') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      or coalesce(v_line->>'quantity', '') !~ '^[1-9][0-9]{0,4}$'
      or jsonb_typeof(v_line->'expected_price') is distinct from 'number'
      or length(coalesce(v_line->>'variation', '')) > 200 then
      return jsonb_build_object('ok', false, 'message', 'Verifique as quantidades e opções do carrinho.');
    end if;
  end loop;

  select jsonb_object_agg(product_id, quantity) into v_quantities
  from (
    select (line->>'product_id')::uuid as product_id, sum((line->>'quantity')::integer) as quantity
    from jsonb_array_elements(p_items) as items(line)
    group by (line->>'product_id')::uuid
  ) grouped;

  for v_line in select value from jsonb_array_elements(p_items) loop
    v_id := (v_line->>'product_id')::uuid;
    v_quantity := (v_line->>'quantity')::integer;
    v_variation := trim(coalesce(v_line->>'variation', ''));
    select value into v_product from jsonb_array_elements(v_store->'products')
    where value->>'id' = v_id::text;

    if v_product is null then
      v_changes := v_changes || jsonb_build_array(jsonb_build_object(
        'product_id', v_id, 'variation', v_variation, 'reason', 'unavailable'));
      continue;
    end if;

    v_stock := coalesce((v_product->>'stock_shop')::numeric, 0);
    v_price := (v_product->>'sale_price')::numeric;
    if (v_quantities->>v_id::text)::numeric > v_stock then
      v_changes := v_changes || jsonb_build_array(jsonb_build_object(
        'product_id', v_id, 'variation', v_variation, 'reason', 'stock', 'stock', greatest(v_stock, 0)));
      continue;
    end if;

    v_options := v_product->'variations';
    if jsonb_typeof(v_options) = 'string' then
      begin
        v_options := (v_product->>'variations')::jsonb;
      exception when invalid_text_representation then
        v_options := to_jsonb(regexp_split_to_array(v_product->>'variations', '[|,;/]+'));
      end;
    end if;
    if jsonb_typeof(v_options) is distinct from 'array' or v_options = '[]'::jsonb then
      v_options := to_jsonb(regexp_split_to_array(coalesce(v_product->>'variation', ''), '[|,;/]+'));
    end if;

    select coalesce(
      min(label) filter (where lower(label) = lower(v_variation)),
      case when count(*) filter (where label <> '') = 0 and v_variation = '' then '' end
    ) into v_choice
    from (
      select trim(case jsonb_typeof(value)
        when 'object' then coalesce(nullif(value->>'label', ''), nullif(value->>'name', ''),
          nullif(value->>'value', ''), value->>'size', '')
        when 'null' then ''
        else value #>> '{}'
      end) as label
      from jsonb_array_elements(v_options)
    ) options;

    if v_choice is null then
      v_changes := v_changes || jsonb_build_array(jsonb_build_object(
        'product_id', v_id, 'variation', v_variation, 'reason', 'variation'));
      continue;
    end if;

    if v_price is distinct from (v_line->>'expected_price')::numeric then
      v_changes := v_changes || jsonb_build_array(jsonb_build_object(
        'product_id', v_id, 'variation', v_variation, 'reason', 'price', 'unit_price', v_price));
      continue;
    end if;

    v_total := v_total + v_price * v_quantity;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'product_id', v_id, 'product_name', v_product->>'name', 'code', v_product->>'code',
      'variation', v_choice, 'quantity', v_quantity, 'unit_price', v_price,
      'total', v_price * v_quantity));
  end loop;

  if jsonb_array_length(v_changes) > 0 then
    return jsonb_build_object('ok', false, 'changes', v_changes);
  end if;

  select string_agg(
    '- ' || (line->>'product_name')
      || case when line->>'variation' <> '' then ' (' || (line->>'variation') || ')' else '' end
      || ' | Qtd: ' || (line->>'quantity')
      || ' | Total: ' || trim_scale((line->>'total')::numeric)::text || ' Kz',
    E'\n' order by position
  ) into v_message
  from jsonb_array_elements(v_lines) with ordinality as items(line, position);

  v_order.order_number := 'ON-' || to_char(now(), 'YYMMDD-HH24MISS') || '-'
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12));
  v_message := 'Encomenda: ' || v_order.order_number || E'\n\n'
    || coalesce(nullif(v_store->'store'->>'welcome_message', ''), 'Olá, quero comprar estes produtos:')
    || E'\n\n' || v_message || E'\n\nTotal: ' || trim_scale(v_total)::text || ' Kz'
    || E'\n\nNome: ' || v_name || E'\nWhatsApp: ' || v_phone || E'\nEndereço: ' || v_address;

  insert into public.online_orders (
    organization_id, order_number, customer_name, customer_phone, customer_address, status,
    source, whatsapp_message, total, checkout_request_id, checkout_items
  ) values (
    p_org_id, v_order.order_number, v_name, v_phone, v_address, 'pending',
    'whatsapp', v_message, v_total, p_request_id, p_items
  ) returning * into v_order;

  insert into public.online_order_items (
    order_id, organization_id, product_id, product_name, code, variation, quantity, unit_price, total
  )
  select v_order.id, p_org_id, line.product_id, line.product_name, line.code,
    nullif(line.variation, ''), line.quantity, line.unit_price, line.total
  from jsonb_to_recordset(v_lines) as line(
    product_id uuid, product_name text, code text, variation text, quantity integer,
    unit_price numeric, total numeric
  );

  return jsonb_build_object('ok', true, 'order', jsonb_build_object(
    'id', v_order.id, 'order_number', v_order.order_number, 'total', v_order.total,
    'whatsapp_message', v_order.whatsapp_message
  ));
end;
$function$;

notify pgrst, 'reload schema';
commit;
