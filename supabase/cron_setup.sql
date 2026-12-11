-- Lunara Push Scheduler Setup (Run once in Supabase SQL Editor after deploying Edge Functions)
-- Stores project URL and cron secret in Supabase Vault so secrets are not stored plaintext in cron.job.
--
-- Step 1: Run these two Vault commands once (replace placeholders):
--   SELECT vault.create_secret('https://<YOUR_PROJECT_REF>.supabase.co/functions/v1/send-scheduled-push', 'lunara_push_scheduler_url');
--   SELECT vault.create_secret('<YOUR_PUSH_CRON_SECRET>', 'lunara_push_cron_secret');
--
-- Step 2: Run the extension, preflight verification, and idempotent cron schedule below:

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

DO $$
DECLARE
  scheduler_url text;
  cron_secret text;
BEGIN
  SELECT decrypted_secret INTO scheduler_url
  FROM vault.decrypted_secrets
  WHERE name = 'lunara_push_scheduler_url'
  LIMIT 1;

  SELECT decrypted_secret INTO cron_secret
  FROM vault.decrypted_secrets
  WHERE name = 'lunara_push_cron_secret'
  LIMIT 1;

  IF scheduler_url IS NULL OR trim(scheduler_url) = '' OR scheduler_url LIKE '%<YOUR_PROJECT_REF>%' THEN
    RAISE EXCEPTION 'Missing or placeholder Vault secret: lunara_push_scheduler_url. Create it via vault.create_secret(...) first.';
  END IF;

  IF cron_secret IS NULL OR trim(cron_secret) = '' OR cron_secret LIKE '%<YOUR_PUSH_CRON_SECRET>%' THEN
    RAISE EXCEPTION 'Missing or placeholder Vault secret: lunara_push_cron_secret. Create it via vault.create_secret(...) first.';
  END IF;
END $$;

SELECT cron.unschedule('lunara-scheduled-push-quarter-hourly')
WHERE EXISTS (
  SELECT 1 FROM cron.job WHERE jobname = 'lunara-scheduled-push-quarter-hourly'
);

-- Invoke send-scheduled-push every 15 minutes so timezone-local windows are respected.
-- Because push_dispatches enforces UNIQUE(idempotency_key) per (user_id, local_date, kind)
-- and retries exclude already-accepted subscriptions, repeated runs cannot duplicate notifications.
SELECT cron.schedule(
  'lunara-scheduled-push-quarter-hourly',
  '*/15 * * * *',
  $$
  SELECT
    net.http_post(
      url := (
        SELECT decrypted_secret
        FROM vault.decrypted_secrets
        WHERE name = 'lunara_push_scheduler_url'
        LIMIT 1
      ),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (
          SELECT decrypted_secret
          FROM vault.decrypted_secrets
          WHERE name = 'lunara_push_cron_secret'
          LIMIT 1
        )
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 10000
    ) AS request_id;
  $$
);
