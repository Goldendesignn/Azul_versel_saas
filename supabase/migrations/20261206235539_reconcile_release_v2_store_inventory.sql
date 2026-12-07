begin;

-- Use the stock already maintained by the catalogue for each company's primary
-- store. Other outlets keep independent quantities in store_product_stocks.
create or replace function public.adjust_store_product_stock(p_store_id uuid, p_product_id uuid, p_delta numeric)
returns numeric language plpgsql security definer set search_path = '' as $$
declare
  v_store public.stores;
  v_quantity numeric;
begin
  if not coalesce(public.can_access_store(p_store_id), false) then
    raise exception 'Sem acesso a esta boutique.' using errcode = '42501';
  end if;
  select * into v_store from public.stores where id = p_store_id and active for share;
  if v_store.id is null or not exists (
    select 1 from public.products where id = p_product_id and organization_id = v_store.organization_id
  ) then
    raise exception 'Produto invalido para esta boutique.' using errcode = '22023';
  end if;

  if v_store.is_primary then
    update public.products set stock_shop = stock_shop + coalesce(p_delta, 0)
    where id = p_product_id and organization_id = v_store.organization_id
      and stock_shop + coalesce(p_delta, 0) >= 0
    returning stock_shop into v_quantity;
  else
    insert into public.store_product_stocks (store_id, product_id, quantity)
    values (p_store_id, p_product_id, 0) on conflict (store_id, product_id) do nothing;
    update public.store_product_stocks
    set quantity = quantity + coalesce(p_delta, 0), updated_at = now()
    where store_id = p_store_id and product_id = p_product_id and quantity + coalesce(p_delta, 0) >= 0
    returning quantity into v_quantity;
  end if;

  if v_quantity is null then
    raise exception 'Stock insuficiente nesta boutique.' using errcode = '22023';
  end if;
  return v_quantity;
end;
$$;

create or replace function public.transfer_warehouse_to_store(
  p_store_id uuid, p_product_id uuid, p_quantity numeric
)
returns table (warehouse_before numeric, warehouse_after numeric, store_before numeric, store_after numeric)
language plpgsql security definer set search_path = '' as $$
declare
  v_warehouse numeric;
  v_store_after numeric;
begin
  if not coalesce(public.can_access_store(p_store_id), false) then
    raise exception 'Sem acesso a esta boutique.' using errcode = '42501';
  end if;
  if p_quantity is null or p_quantity <= 0 or p_quantity >= 'Infinity'::numeric then
    raise exception 'Quantidade invalida.' using errcode = '22023';
  end if;

  select coalesce(p.stock_warehouse, 0) into v_warehouse
  from public.products p join public.stores s on s.organization_id = p.organization_id
  where p.id = p_product_id and s.id = p_store_id
  for update of p;
  if not found then
    raise exception 'Produto invalido para esta boutique.' using errcode = '22023';
  end if;
  if v_warehouse < p_quantity then
    raise exception 'Stock de armazem insuficiente.' using errcode = '22023';
  end if;

  update public.products set stock_warehouse = v_warehouse - p_quantity where id = p_product_id;
  v_store_after := public.adjust_store_product_stock(p_store_id, p_product_id, p_quantity);
  return query select v_warehouse, v_warehouse - p_quantity, v_store_after - p_quantity, v_store_after;
end;
$$;

-- Use the same validated transaction for both the primary and selected outlets.
create function public.register_inventory_purchase(
  p_organization_id uuid, p_request_id uuid, p_supplier text, p_is_credit boolean,
  p_paid_amount numeric, p_created_at timestamptz, p_stock_mode text, p_items jsonb, p_store_id uuid
)
returns public.purchases language plpgsql security definer set search_path = '' as $$
declare
  v_supplier text := btrim(coalesce(p_supplier, ''));
  v_user uuid := auth.uid();
  v_store_id uuid;
  v_is_primary boolean;
  v_purchase public.purchases;
  v_product public.products;
  v_input record;
  v_hash bytea;
  v_total numeric := 0;
  v_paid numeric;
  v_remaining numeric;
  v_variation text;
  v_lines jsonb;
begin
  if v_user is null or not coalesce(public.is_org_member(p_organization_id), false) then
    raise exception 'Sem acesso a esta empresa.' using errcode = '42501';
  end if;
  if p_request_id is null or v_supplier = '' or p_stock_mode is null or p_stock_mode not in ('armazem', 'loja')
    or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Indique o fornecedor e pelo menos um artigo válido.' using errcode = '22023';
  end if;

  -- Serializes simultaneous purchases in one company as well as retries.
  perform pg_advisory_xact_lock(hashtextextended('inventory-purchase:' || p_organization_id::text, 0));
  select id, is_primary into v_store_id, v_is_primary from public.stores
  where organization_id = p_organization_id and active
    and case when p_store_id is null then is_primary else id = p_store_id end
  for share;
  if v_store_id is null then
    raise exception 'Selecione uma boutique ativa da empresa para registar a compra.' using errcode = '22023';
  end if;
  if not coalesce(public.can_access_store(v_store_id), false) then
    raise exception 'O seu utilizador não tem acesso à boutique da compra.' using errcode = '42501';
  end if;

  v_hash := sha256(convert_to(jsonb_build_array(v_supplier, coalesce(p_is_credit, false),
    coalesce(p_paid_amount, 0), p_created_at, p_stock_mode, p_items)::text, 'UTF8'));
  select * into v_purchase from public.purchases
  where organization_id = p_organization_id and purchase_request_id = p_request_id;
  if found then
    if v_purchase.purchase_request_hash is distinct from v_hash or v_purchase.store_id is distinct from v_store_id then
      raise exception 'Esta referência já foi usada numa compra com dados diferentes. Consulte o histórico.' using errcode = '22023';
    end if;
    return v_purchase;
  end if;

  select sum(i.quantity * i.purchase_price) into v_total
  from jsonb_to_recordset(p_items) as i(quantity numeric, purchase_price numeric);
  if v_total is null or v_total < 0 or v_total >= 'Infinity'::numeric then
    raise exception 'Verifique o total da compra.' using errcode = '22023';
  end if;
  v_paid := case when p_is_credit then least(v_total, greatest(0, coalesce(p_paid_amount, 0))) else v_total end;
  v_remaining := v_total - v_paid;

  perform public.upsert_supplier_for_org(p_organization_id, v_supplier, '', '', '');
  insert into public.purchases (organization_id, store_id, supplier, total, paid_amount, remaining_amount,
    is_credit, created_at, created_by, user_name, purchase_request_id, purchase_request_hash)
  values (p_organization_id, v_store_id, v_supplier, v_total, v_paid, v_remaining, v_remaining > 0,
    coalesce(p_created_at, now()), v_user, coalesce(auth.jwt()->>'email', ''), p_request_id, v_hash)
  returning * into v_purchase;

  for v_input in select * from jsonb_to_recordset(p_items) as i(
    name text, code text, category text, photo text, unit text, variations jsonb,
    quantity numeric, purchase_price numeric, sale_price numeric
  ) loop
    if coalesce(v_input.name, '') = '' or v_input.quantity is null or v_input.quantity <= 0
      or v_input.quantity >= 'Infinity'::numeric or v_input.purchase_price is null
      or v_input.purchase_price < 0 or v_input.purchase_price >= 'Infinity'::numeric
      or coalesce(v_input.sale_price, 0) < 0 or coalesce(v_input.sale_price, 0) >= 'Infinity'::numeric
      or jsonb_typeof(v_input.variations) is distinct from 'array' then
      raise exception 'Verifique as quantidades, os preços e as opções dos artigos.' using errcode = '22023';
    end if;
    select coalesce(string_agg(label, ' | ' order by position), '') into v_variation
    from jsonb_array_elements_text(v_input.variations) with ordinality as options(label, position);

    -- Keep the catalogue matching rules used by Nova Compra, including items
    -- without a reference and multiple products with the same name.
    select * into v_product from public.products p
    where p.organization_id = p_organization_id and
      case when coalesce(v_input.code, '') <> '' then p.code = v_input.code
        else p.name = v_input.name and p.unit = v_input.unit and p.variation = v_variation
          and p.purchase_price = v_input.purchase_price and p.sale_price = v_input.sale_price end
    order by p.created_at desc, p.id
    limit 1 for update;

    if found then
      update public.products as p set supplier = v_supplier,
        category = coalesce(nullif(v_input.category, ''), p.category, ''),
        code = coalesce(nullif(v_input.code, ''), p.code, ''),
        photo = coalesce(nullif(v_input.photo, ''), p.photo, ''),
        unit = v_input.unit,
        variation = coalesce(nullif(v_variation, ''), p.variation, ''),
        variations = case when v_input.variations = '[]' then coalesce(p.variations, '[]') else v_input.variations end,
        purchase_price = coalesce(nullif(v_input.purchase_price, 0), p.purchase_price, 0),
        sale_price = coalesce(nullif(v_input.sale_price, 0), p.sale_price, 0),
        stock_warehouse = stock_warehouse + case when p_stock_mode = 'armazem' then v_input.quantity else 0 end,
        stock_shop = stock_shop + case when p_stock_mode = 'loja' and v_is_primary then v_input.quantity else 0 end
      where p.id = v_product.id and p.organization_id = p_organization_id
      returning * into v_product;
    else
      insert into public.products (organization_id, name, category, supplier, code, photo, unit, variation,
        variations, purchase_price, sale_price, stock_warehouse, stock_shop, min_stock)
      values (p_organization_id, v_input.name, coalesce(v_input.category, ''), v_supplier, coalesce(v_input.code, ''),
        coalesce(v_input.photo, ''), v_input.unit, v_variation, v_input.variations,
        v_input.purchase_price, coalesce(v_input.sale_price, 0),
        case when p_stock_mode = 'armazem' then v_input.quantity else 0 end,
        case when p_stock_mode = 'loja' and v_is_primary then v_input.quantity else 0 end, 0)
      returning * into v_product;
    end if;

    if p_stock_mode = 'loja' and not v_is_primary then
      perform public.adjust_store_product_stock(v_store_id, v_product.id, v_input.quantity);
    end if;

    insert into public.purchase_items (purchase_id, product_id, product_name, category, code, photo, variation,
      variations, purchase_price, sale_price, quantity, unit, supplier)
    values (v_purchase.id, v_product.id, v_product.name, coalesce(v_product.category, ''),
      coalesce(v_product.code, ''), coalesce(v_product.photo, ''), coalesce(v_product.variation, ''),
      coalesce(v_product.variations, '[]'), coalesce(v_product.purchase_price, 0),
      coalesce(v_product.sale_price, 0), v_input.quantity, v_product.unit, v_supplier);
  end loop;

  v_lines := jsonb_build_array(jsonb_build_object('account_code','13','account_name','Stock','debit',v_total,'credit',0));
  if v_paid > 0 then
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('account_code','11','account_name','Caixa / Banco','debit',0,'credit',v_paid));
  end if;
  if v_remaining > 0 then
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('account_code','21','account_name','Fornecedores','debit',0,'credit',v_remaining));
  end if;
  perform public.create_accounting_entry_for_org(p_organization_id, 'purchase', v_purchase.id,
    (v_purchase.created_at at time zone 'Africa/Luanda')::date, 'Compra fornecedor ' || v_supplier, v_lines);
  return v_purchase;
end;
$$;

revoke all on function public.register_inventory_purchase(uuid,uuid,text,boolean,numeric,timestamptz,text,jsonb,uuid)
  from public, anon, authenticated;
grant execute on function public.register_inventory_purchase(uuid,uuid,text,boolean,numeric,timestamptz,text,jsonb,uuid)
  to authenticated;

-- Older screens and queued requests still use the eight-argument contract.
create or replace function public.register_inventory_purchase(
  p_organization_id uuid, p_request_id uuid, p_supplier text, p_is_credit boolean,
  p_paid_amount numeric, p_created_at timestamptz, p_stock_mode text, p_items jsonb
)
returns public.purchases language sql set search_path = '' as $$
  select * from public.register_inventory_purchase(p_organization_id, p_request_id, p_supplier, p_is_credit,
    p_paid_amount, p_created_at, p_stock_mode, p_items, null::uuid);
$$;

notify pgrst, 'reload schema';
commit;
