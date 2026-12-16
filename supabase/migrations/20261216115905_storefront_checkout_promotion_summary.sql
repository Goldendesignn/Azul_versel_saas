alter table public.online_orders
  add column checkout_regular_total numeric check (checkout_regular_total >= 0);

create or replace function public.submit_storefront_campaign_order(
  p_org_id uuid, p_request_id uuid, p_customer_name text, p_customer_phone text,
  p_customer_address text, p_items jsonb, p_delivery jsonb, p_attribution jsonb,
  p_source text, p_tracking_key text, p_offer jsonb
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_quote jsonb;
  v_order public.online_orders%rowtype;
  v_result jsonb;
  v_existing boolean;
  v_id uuid;
  v_campaign uuid;
  v_discount numeric;
  v_delivery_discount numeric;
  v_regular_total numeric;
  v_article_total numeric;
  v_item_discount numeric;
  v_savings numeric;
  v_details text;
  v_message text;
begin
  if p_org_id is null or p_request_id is null or coalesce(p_tracking_key,'') !~ '^[0-9a-f]{64}$'
    or (p_offer is not null and (jsonb_typeof(p_offer) <> 'object' or length(p_offer::text) > 10000)) then
    return jsonb_build_object('ok',false,'message','Verifique os dados da encomenda.');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_org_id::text || ':' || p_request_id::text,0));
  select * into v_order from public.online_orders where organization_id = p_org_id and checkout_request_id = p_request_id;
  v_existing := found;
  if v_existing then
    if v_order.checkout_delivery_discount > 0 then
      if p_delivery->'fee' is distinct from to_jsonb(v_order.checkout_delivery_fee+v_order.checkout_delivery_discount) then
        return jsonb_build_object('ok',false,'message','A entrega foi alterada. Volte a confirmar o pedido.');
      end if;
      p_delivery := jsonb_set(p_delivery,'{fee}',to_jsonb(v_order.checkout_delivery_fee));
    end if;
  else
    if exists (select 1 from azul_storefront.campaigns where organization_id = p_org_id and enabled and kind <> 'stock') then
      perform pg_advisory_xact_lock(hashtextextended('campaign:' || p_org_id::text,0));
    end if;
    if coalesce(p_offer->>'id','') ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
      v_campaign := (p_offer->>'id')::uuid;
    end if;
    v_quote := azul_storefront.campaign_quote(p_org_id,p_items,p_delivery->>'area',p_offer->>'code',v_campaign,clock_timestamp());
    if v_quote is null then return jsonb_build_object('ok',false,'message','Verifique o carrinho.'); end if;
    v_discount := (v_quote->>'discount')::numeric;
    v_delivery_discount := (v_quote->>'delivery_discount')::numeric;
    if v_quote->'awards' is distinct from coalesce(p_offer->'awards','[]') then
      insert into azul_storefront.checkout_outcomes (organization_id, request_id)
        select organization_id,p_request_id from public.online_store_settings
        where organization_id = p_org_id and active on conflict do nothing;
      return jsonb_build_object('ok',false,'error','campaign_quote','quote',v_quote,
        'message','A oferta mudou. Confira o novo total e confirme novamente.');
    end if;
  end if;

  v_result := public.submit_storefront_order_tracked(p_org_id,p_request_id,p_customer_name,p_customer_phone,
    p_customer_address,p_items,p_delivery,p_attribution,p_source,p_tracking_key);
  if v_result->'ok' is distinct from 'true'::jsonb then return v_result; end if;
  if v_existing then
    v_savings := greatest(0, coalesce(v_order.checkout_regular_total, v_order.total + v_order.checkout_discount)
      - v_order.total) + v_order.checkout_delivery_discount;
    return jsonb_set(v_result, '{order}', v_result->'order' || jsonb_build_object('savings', v_savings));
  end if;
  v_id := (v_result->'order'->>'id')::uuid;

  select coalesce(sum(greatest(i.unit_price, coalesce(d.online_price, p.sale_price, i.unit_price)) * i.quantity), 0),
         coalesce(sum(i.total), 0)
    into v_regular_total, v_article_total
    from public.online_order_items i
    left join public.products p on p.id = i.product_id and p.organization_id = i.organization_id
    left join public.online_product_details d on d.product_id = i.product_id
      and d.organization_id = i.organization_id and d.active
    where i.order_id = v_id and i.organization_id = p_org_id;
  v_item_discount := greatest(0, v_regular_total - v_article_total);
  v_savings := v_item_discount + v_discount + v_delivery_discount;
  if v_savings = 0 then return v_result; end if;

  insert into azul_storefront.campaign_orders (order_id,campaign_id,name,discount,delivery_discount)
  select v_id,(award->>'id')::uuid,award->>'name',coalesce((award->>'discount')::numeric,0),
    coalesce((award->>'delivery_discount')::numeric,0) from jsonb_array_elements(v_quote->'awards') award;
  select string_agg(name || case when delivery_discount > 0 then ' (entrega)' else '' end
      || ': -' || trim_scale(discount+delivery_discount)::text || ' Kz', E'\n' order by name)
    into v_details from azul_storefront.campaign_orders where order_id = v_id;
  -- Preserve the article and customer details, and replace the pre-campaign order totals.
  select regexp_replace(whatsapp_message,E'\\n\\n(Entrega a confirmar\\.\\s*$|Entrega: [0-9.]+ Kz\\nTotal a pagar: [0-9.]+ Kz\\s*$)','')
    into v_message from public.online_orders where id = v_id and organization_id = p_org_id;
  v_message := regexp_replace(v_message, E'\\n\\nTotal: [0-9.]+ Kz\\n\\nNome: ', E'\n\nNome: ');
  update public.online_orders set total = total-v_discount, checkout_discount = v_discount,
    checkout_regular_total = v_regular_total,
    checkout_delivery_fee = checkout_delivery_fee-v_delivery_discount, checkout_delivery_discount = v_delivery_discount,
    whatsapp_message = concat_ws(E'\n', v_message || E'\n',
      'Preço normal dos artigos: ' || trim_scale(v_regular_total)::text || ' Kz',
      case when v_item_discount > 0 then 'Promoções dos artigos: -' || trim_scale(v_item_discount)::text || ' Kz' end,
      v_details,
      'Poupança total: ' || trim_scale(v_savings)::text || ' Kz',
      'Subtotal dos artigos: ' || trim_scale(total-v_discount)::text || ' Kz',
      case when checkout_delivery_fee is null then 'Entrega a confirmar.'
        else 'Entrega: ' || trim_scale(checkout_delivery_fee-v_delivery_discount)::text || E' Kz\nTotal a pagar: ' ||
          trim_scale(total-v_discount+checkout_delivery_fee-v_delivery_discount)::text || ' Kz' end)
  where id = v_id and organization_id = p_org_id returning * into v_order;

  return jsonb_set(v_result,'{order}',v_result->'order' || jsonb_build_object(
    'total',v_order.total,'savings',v_savings,'delivery_fee',v_order.checkout_delivery_fee,
    'payable_total',v_order.total+v_order.checkout_delivery_fee,'whatsapp_message',v_order.whatsapp_message));
end;
$$;
