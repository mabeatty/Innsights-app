-- Weekdays, hourly, working hours only (Central), like the waiver and draw status scans.
select cron.schedule('contract-intake-hourly', '23 13-23 * * 1-5', $$
  select net.http_post(
    url := 'https://zwkelhwxvfthpdlquill.supabase.co/functions/v1/contract-intake',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', (select cron_token from public.intake_config)),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
$$);
