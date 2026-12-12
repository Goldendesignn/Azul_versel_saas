begin;

alter table public.online_order_items
  add column try_on_sizes text[] not null default '{}'
  check (cardinality(try_on_sizes) <= 2);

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
    'try_on_sizes_enabled', coalesce(v_preferences->'try_on_sizes_enabled' = 'true'::jsonb, false)));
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

-- This canonical writer receives all storefront checkout variants and still bills the requested quantity.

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
  v_labels text[];
  v_try_on jsonb;
  v_try_on_sizes text[];
  v_has_try_on boolean := false;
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
    if v_line ? 'try_on_sizes' then
      v_try_on := v_line->'try_on_sizes';
      if jsonb_typeof(v_try_on) is distinct from 'array' then
        return jsonb_build_object('ok', false, 'message', 'Verifique os tamanhos para experimentar.');
      end if;
      if jsonb_array_length(v_try_on) > 2 or exists (
        select 1 from jsonb_array_elements(v_try_on) as sizes(size)
        where jsonb_typeof(size) is distinct from 'string' or length(trim(size #>> '{}')) not between 1 and 200
      ) then
        return jsonb_build_object('ok', false, 'message', 'Escolha até dois tamanhos adicionais para experimentar.');
      end if;
      if v_try_on <> '[]'::jsonb then
        if (v_line->>'quantity') <> '1' then
          return jsonb_build_object('ok', false, 'message', 'Experimente tamanhos para uma unidade por linha do carrinho.');
        end if;
        v_has_try_on := true;
      end if;
    end if;
  end loop;

  if v_has_try_on and not exists (
    select 1 from public.online_store_settings
    where organization_id = p_org_id and active
      and storefront_preferences->'try_on_sizes_enabled' = 'true'::jsonb
  ) then
    return jsonb_build_object('ok', false, 'message', 'A prova de tamanhos na entrega já não está disponível nesta loja. Retire os tamanhos adicionais para continuar.');
  end if;

  select jsonb_object_agg(product_id, jsonb_build_object('quantity', quantity, 'to_bring', to_bring))
  into v_quantities
  from (
    select (line->>'product_id')::uuid as product_id, sum((line->>'quantity')::integer) as quantity,
      sum((line->>'quantity')::integer + coalesce(jsonb_array_length(line->'try_on_sizes'), 0)) as to_bring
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
    if (v_quantities->v_id::text->>'quantity')::numeric > v_stock then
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

    select coalesce(array_agg(label), '{}'::text[]) into v_labels
    from (
      select trim(case jsonb_typeof(value)
        when 'object' then coalesce(nullif(value->>'label', ''), nullif(value->>'name', ''),
          nullif(value->>'value', ''), value->>'size', '')
        when 'null' then ''
        else value #>> '{}'
      end) as label
      from jsonb_array_elements(v_options)
    ) options;
    select coalesce(
      min(label) filter (where lower(label) = lower(v_variation)),
      case when count(*) filter (where label <> '') = 0 and v_variation = '' then '' end
    ) into v_choice
    from unnest(v_labels) as options(label);

    if v_choice is null then
      v_changes := v_changes || jsonb_build_array(jsonb_build_object(
        'product_id', v_id, 'variation', v_variation, 'reason', 'variation'));
      continue;
    end if;

    v_try_on := coalesce(v_line->'try_on_sizes', '[]'::jsonb);
    v_try_on_sizes := '{}'::text[];
    if v_try_on <> '[]'::jsonb then
      select array(
        select (select min(label) from unnest(v_labels) as options(label)
          where lower(label) = lower(trim(size)))
        from jsonb_array_elements_text(v_try_on) with ordinality as requested(size, position)
        order by position
      ) into v_try_on_sizes;
      if v_choice = '' or array_position(v_try_on_sizes, null) is not null
        or v_choice = any(v_try_on_sizes)
        or cardinality(v_try_on_sizes) <> (select count(distinct size) from unnest(v_try_on_sizes) as sizes(size)) then
        v_changes := v_changes || jsonb_build_array(jsonb_build_object(
          'product_id', v_id, 'variation', v_variation, 'reason', 'try_on_sizes'));
        continue;
      end if;
      if (v_quantities->v_id::text->>'to_bring')::numeric > v_stock then
        v_changes := v_changes || jsonb_build_array(jsonb_build_object(
          'product_id', v_id, 'variation', v_variation, 'reason', 'try_on_stock'));
        continue;
      end if;
    end if;

    if v_price is distinct from (v_line->>'expected_price')::numeric then
      v_changes := v_changes || jsonb_build_array(jsonb_build_object(
        'product_id', v_id, 'variation', v_variation, 'reason', 'price', 'unit_price', v_price));
      continue;
    end if;

    v_total := v_total + v_price * v_quantity;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'product_id', v_id, 'product_name', v_product->>'name', 'code', v_product->>'code',
      'variation', v_choice, 'try_on_sizes', to_jsonb(v_try_on_sizes),
      'quantity', v_quantity, 'unit_price', v_price,
      'total', v_price * v_quantity));
  end loop;

  if jsonb_array_length(v_changes) > 0 then
    return jsonb_build_object('ok', false, 'changes', v_changes);
  end if;

  select string_agg(
    '- ' || (line->>'product_name')
      || case when line->>'variation' <> '' then ' (' || (line->>'variation') || ')' else '' end
      || case when line->'try_on_sizes' <> '[]'::jsonb then
        ' | Experimentar na entrega: ' || (line->>'variation') || ', ' || (
          select string_agg(size, ', ' order by position)
          from jsonb_array_elements_text(line->'try_on_sizes') with ordinality as sizes(size, position)
        ) || ' | Qtd a comprar: '
        else ' | Qtd: ' end || (line->>'quantity')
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
    order_id, organization_id, product_id, product_name, code, variation, try_on_sizes, quantity, unit_price, total
  )
  select v_order.id, p_org_id, line.product_id, line.product_name, line.code,
    nullif(line.variation, ''), line.try_on_sizes, line.quantity, line.unit_price, line.total
  from jsonb_to_recordset(v_lines) as line(
    product_id uuid, product_name text, code text, variation text, try_on_sizes text[], quantity integer,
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
