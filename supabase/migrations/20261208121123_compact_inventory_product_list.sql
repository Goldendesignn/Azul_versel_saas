begin;

create view public.inventory_product_list with (security_invoker = true) as
select
  p.id, p.organization_id, p.name, p.category, p.supplier,
  p.purchase_price, p.sale_price, p.stock_warehouse, p.stock_shop, p.min_stock,
  p.created_at, p.code, p.variation, p.variations, p.hidden_from_pos, p.unit,
  case when octet_length(p.photo) <= 4096 then p.photo end as photo,
  case when octet_length(p.photo) > 4096 then octet_length(p.photo) end as deferred_photo_bytes
from public.products p;

revoke all on public.inventory_product_list from public, anon, authenticated;
grant select on public.inventory_product_list to authenticated;
notify pgrst, 'reload schema';

commit;
