begin;

-- Already open forms and queued purchases may still send full-size photos.
-- Keep both RPC signatures available while clients switch to smaller uploads.
alter function public.register_inventory_purchase(uuid,uuid,text,boolean,numeric,timestamptz,text,jsonb,uuid)
  set statement_timeout = '40s';
alter function public.register_inventory_purchase(uuid,uuid,text,boolean,numeric,timestamptz,text,jsonb)
  set statement_timeout = '40s';
alter function public.register_inventory_purchase(uuid,uuid,text,boolean,numeric,timestamptz,text,jsonb,uuid)
  set lock_timeout = '4s';

notify pgrst, 'reload schema';
commit;
