-- Run once after deploying send-meta-purchases with JWT verification enabled.
-- Create these Supabase Vault entries before running this script:
-- azul_meta_worker_url: https://<project-ref>.supabase.co/functions/v1/send-meta-purchases
-- azul_meta_job_secret: the dedicated 32+ character Edge Function secret AZUL_META_JOB_SECRET
-- azul_meta_worker_jwt: the project's signed legacy anon JWT
-- Merchant Pixel IDs and tokens are configured in Azul > Venda Online > Configuração > Meta Ads.

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

do $$
begin
  if not exists (
    select 1 from vault.decrypted_secrets
    where name = 'azul_meta_worker_url'
      and decrypted_secret ~ '^https://[a-z0-9]+\.supabase\.co/functions/v1/send-meta-purchases$'
  ) or not exists (
    select 1 from vault.decrypted_secrets
    where name = 'azul_meta_job_secret' and length(decrypted_secret) >= 32
  ) or not exists (
    select 1 from vault.decrypted_secrets
    where name = 'azul_meta_worker_jwt'
      and decrypted_secret ~ '^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'
  ) then
    raise exception 'Configure the Meta worker URL, job secret and gateway JWT in Supabase Vault first.';
  end if;
end;
$$;

select cron.schedule('azul-meta-purchases', '* * * * *', $job$
  select net.http_post(
    url := worker.decrypted_secret,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-azul-meta-job-secret', token.decrypted_secret,
      'Authorization', 'Bearer ' || gateway.decrypted_secret
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  )
  from vault.decrypted_secrets worker
  cross join vault.decrypted_secrets token
  cross join vault.decrypted_secrets gateway
  where worker.name = 'azul_meta_worker_url'
    and worker.decrypted_secret ~ '^https://[a-z0-9]+\.supabase\.co/functions/v1/send-meta-purchases$'
    and token.name = 'azul_meta_job_secret'
    and gateway.name = 'azul_meta_worker_jwt';
$job$);
