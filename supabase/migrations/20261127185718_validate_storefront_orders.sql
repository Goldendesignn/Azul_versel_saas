alter table public.online_orders
  add column if not exists checkout_request_id uuid,
  add column if not exists checkout_items jsonb;

create unique index if not exists online_orders_checkout_request_idx
  on public.online_orders (organization_id, checkout_request_id)
  where checkout_request_id is not null;

create or replace function public.submit_online_order(
  p_org_id uuid,
  p_request_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_customer_address text,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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

  -- The same catalogue payload defines published products and current promotion prices.
  v_store := public.get_online_store(p_org_id, null::text);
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
$$;

revoke all on function public.submit_online_order(uuid, uuid, text, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.submit_online_order(uuid, uuid, text, text, text, jsonb)
  to anon, authenticated;

-- Retire the old public endpoint, which accepted unchecked cart lines and prices.
revoke execute on function public.create_online_order(uuid, text, text, text, text, jsonb, text)
  from public, anon, authenticated;
