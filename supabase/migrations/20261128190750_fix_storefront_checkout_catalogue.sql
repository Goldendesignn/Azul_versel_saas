-- Use the current catalogue RPC for the same published products and prices as the storefront.
-- Keep order validation and idempotency in the existing checkout function.
do $$
declare
  v_definition text := pg_get_functiondef(
    'public.submit_online_order(uuid,uuid,text,text,text,jsonb)'::regprocedure
  );
  v_old_call constant text := 'public.get_online_store(p_org_id, null::text)';
  v_new_call constant text := 'public.get_storefront_page(p_org_id, null::text, null::uuid)';
begin
  perform 'public.get_storefront_page(uuid,text,uuid)'::regprocedure;

  if strpos(v_definition, v_old_call) > 0 then
    execute replace(v_definition, v_old_call, v_new_call);
  elsif strpos(v_definition, v_new_call) = 0 then
    raise exception 'Unexpected catalogue call in public.submit_online_order';
  end if;
end;
$$;

-- Multi-store deployments assign an online order to the active primary store
-- before insertion. Public checkout customers have no staff store assignment.
do $$
declare
  v_definition text;
  v_staff_check constant text := 'if not public.can_access_store(new.store_id) then';
  v_checkout_check constant text := $check$if not public.can_access_store(new.store_id) and not (
    tg_relid = 'public.online_orders'::regclass
    and tg_op = 'INSERT'
    and current_setting('role', true) = 'anon'
    and auth.uid() is null
    and coalesce(to_jsonb(new)->>'source' = 'whatsapp', false)
    and to_jsonb(new)->>'checkout_request_id' is not null
    and not pg_catalog.has_any_column_privilege('anon', tg_relid, 'INSERT')
    and exists (
      select 1 from public.stores s
      where s.id = new.store_id and s.organization_id = new.organization_id
        and s.is_primary and s.active
    )
  ) then$check$;
begin
  select pg_get_functiondef(tgfoid) into v_definition
  from pg_trigger
  where tgrelid = 'public.online_orders'::regclass
    and tgname = 'online_orders_apply_store_scope' and not tgisinternal;

  if v_definition is null then
    return;
  end if;
  if strpos(v_definition, v_staff_check) > 0 then
    execute replace(v_definition, v_staff_check, v_checkout_check);
  elsif strpos(v_definition, v_checkout_check) = 0 then
    raise exception 'Unexpected store access check in the online order trigger';
  end if;
end;
$$;
