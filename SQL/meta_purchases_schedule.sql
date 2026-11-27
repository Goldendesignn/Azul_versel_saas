-- Run once after deploying send-meta-purchases with JWT verification enabled.
-- Store owners configure their Pixel and token in Azul: Loja online > Meta Ads.
-- META_DESTINATIONS is optional for legacy connections already configured in Edge Functions Secrets.
-- Configure campaign_id={{campaign.id}}&adset_id={{adset.id}}&ad_id={{ad.id}} in Meta Ads.
-- In Supabase Vault create azul_meta_worker_url (the full Edge Function URL)
-- and azul_meta_job_secret (the same random 32+ character value used as the
-- AZUL_META_JOB_SECRET Edge Function secret). Add azul_meta_worker_jwt using the
-- project's signed legacy anon JWT for the gateway. Never place secrets in this file.
do $$
begin
  if not exists (select 1 from vault.decrypted_secrets
    where name = 'azul_meta_worker_url'
      and decrypted_secret ~ '^https://[a-z0-9]+\.supabase\.co/functions/v1/send-meta-purchases$')
    or not exists (select 1 from vault.decrypted_secrets
    where name = 'azul_meta_job_secret' and length(decrypted_secret) >= 32)
    or not exists (select 1 from vault.decrypted_secrets
    where name = 'azul_meta_worker_jwt' and decrypted_secret ~ '^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+
    raise exception 'Configure the Meta worker URL, job secret and gateway JWT in Supabase Vault first.';
  end if;
end;
$$;

select cron.schedule('azul-meta-purchases', '* * * * *', $job$
  select net.http_post(
    url := worker.decrypted_secret,
    headers := jsonb_build_object('Content-Type','application/json',
      'x-azul-meta-job-secret', token.decrypted_secret,
      'Authorization', 'Bearer ' || gateway.decrypted_secret),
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
) then
    raise exception 'Configure the Meta worker URL and job secret in Supabase Vault first.';
  end if;
end;
$$;

select cron.schedule('azul-meta-purchases', '* * * * *', $job$
  select net.http_post(
    url := worker.decrypted_secret,
    headers := jsonb_build_object('Content-Type','application/json',
      'x-azul-meta-job-secret', token.decrypted_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  )
  from vault.decrypted_secrets worker
  cross join vault.decrypted_secrets token
  where worker.name = 'azul_meta_worker_url'
    and worker.decrypted_secret ~ '^https://[a-z0-9]+\.supabase\.co/functions/v1/send-meta-purchases$'
    and token.name = 'azul_meta_job_secret';
$job$);
