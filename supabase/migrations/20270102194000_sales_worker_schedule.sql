create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

create function public.run_sales_worker() returns bigint
language plpgsql set search_path = '' as $$
declare worker_url text; worker_secret text;
begin
  select decrypted_secret into worker_url from vault.decrypted_secrets where name = 'sales_worker_url' limit 1;
  select decrypted_secret into worker_secret from vault.decrypted_secrets where name = 'sales_worker_secret' limit 1;
  if worker_url is null or worker_secret is null then return null; end if;
  return net.http_post(url := worker_url,
    headers := jsonb_build_object('Content-Type','application/json','x-sales-worker',worker_secret),
    body := '{}'::jsonb, timeout_milliseconds := 120000);
end $$;
revoke all on function public.run_sales_worker() from public, anon, authenticated;
select cron.schedule('synq-sales-delivery', '* * * * *', 'select public.run_sales_worker();');
