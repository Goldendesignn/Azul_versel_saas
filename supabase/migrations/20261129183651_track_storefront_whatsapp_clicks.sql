alter table azul_meta.web_event_outbox drop constraint web_event_outbox_event_name_check;
alter table azul_meta.web_event_outbox add constraint web_event_outbox_event_name_check
  check (event_name in ('PageView', 'ViewContent', 'AddToCart', 'WhatsAppClick'));

do $$
declare
  v_def text := pg_get_functiondef(
    'public.enqueue_meta_web_event(uuid,uuid,uuid,text,boolean,uuid,integer,numeric,text,text,boolean)'::regprocedure
  );
  v_events constant text := $events$('PageView', 'ViewContent', 'AddToCart')$events$;
  v_guard constant text := $guard$(p_event_name <> 'PageView' and p_product_id is null)$guard$;
begin
  if strpos(v_def, v_events) = 0 or strpos(v_def, v_guard) = 0 then
    raise exception 'Unexpected event checks in enqueue_meta_web_event';
  end if;
  v_def := replace(v_def, v_events, $events$('PageView', 'ViewContent', 'AddToCart', 'WhatsAppClick')$events$);
  v_def := replace(v_def, v_guard, v_guard
    || $guard$ or (p_event_name = 'WhatsAppClick' and p_on_product is distinct from true)$guard$);
  execute v_def;
end;
$$;

create table azul_meta.whatsapp_click_daily (
  organization_id uuid not null references public.online_store_settings(organization_id) on delete cascade,
  day date not null,
  clicks bigint not null default 0 check (clicks >= 0),
  primary key (organization_id, day)
);

revoke all on azul_meta.whatsapp_click_daily from public, anon, authenticated;

create function azul_meta.count_whatsapp_click()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into azul_meta.whatsapp_click_daily as counts (organization_id, day, clicks)
  values (new.organization_id, (new.created_at at time zone 'Africa/Luanda')::date, 1)
  on conflict (organization_id, day) do update set clicks = counts.clicks + 1;
  return new;
end;
$$;

revoke all on function azul_meta.count_whatsapp_click() from public, anon, authenticated;

create trigger meta_count_whatsapp_click after insert on azul_meta.web_event_outbox
for each row when (new.event_name = 'WhatsAppClick' and new.test_event_code is null)
execute function azul_meta.count_whatsapp_click();

create function public.get_online_whatsapp_stats(p_org_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  first_day date := (now() at time zone 'Africa/Luanda')::date - 6;
  since timestamptz := first_day::timestamp at time zone 'Africa/Luanda';
begin
  if auth.uid() is null or not coalesce(public.is_org_owner(p_org_id), false) then return null; end if;
  return jsonb_build_object(
    'clicks', coalesce((select sum(clicks) from azul_meta.whatsapp_click_daily
      where organization_id = p_org_id and day >= first_day), 0),
    'confirmed', (select count(*) from public.online_orders
      where organization_id = p_org_id and created_at >= since
        and status in ('confirmed', 'planned', 'preparing', 'delivered')),
    'paid', (select count(*) from public.online_order_payments
      where organization_id = p_org_id and paid_at >= since)
  );
end;
$$;

revoke all on function public.get_online_whatsapp_stats(uuid) from public, anon, authenticated;
grant execute on function public.get_online_whatsapp_stats(uuid) to authenticated;
notify pgrst, 'reload schema';
