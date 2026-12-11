-- Lunara Push Notifications V1
-- Adds multi-device Web Push subscriptions, scheduled Morning/Affirmation preferences,
-- idempotent push dispatch logs, per-device delivery attempts, and secure RPCs.

-- 1. Extend existing user_preferences with scheduled push preferences & timezone
ALTER TABLE public.user_preferences
  ADD COLUMN IF NOT EXISTS push_morning_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS push_affirmation_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS push_morning_time text NOT NULL DEFAULT '08:30',
  ADD COLUMN IF NOT EXISTS push_affirmation_time text NOT NULL DEFAULT '19:00',
  ADD COLUMN IF NOT EXISTS timezone text NOT NULL DEFAULT 'UTC';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'user_preferences_push_morning_time_check'
  ) THEN
    ALTER TABLE public.user_preferences
      ADD CONSTRAINT user_preferences_push_morning_time_check
      CHECK (push_morning_time ~ '^([01]\d|2[0-3]):[0-5]\d$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'user_preferences_push_affirmation_time_check'
  ) THEN
    ALTER TABLE public.user_preferences
      ADD CONSTRAINT user_preferences_push_affirmation_time_check
      CHECK (push_affirmation_time ~ '^([01]\d|2[0-3]):[0-5]\d$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'user_preferences_timezone_check'
  ) THEN
    ALTER TABLE public.user_preferences
      ADD CONSTRAINT user_preferences_timezone_check
      CHECK (length(trim(timezone)) > 0 AND length(timezone) <= 80);
  END IF;
END $$;

-- 2. Device Push Subscriptions (multi-device per user; cryptographic keys strictly private)
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint text NOT NULL CHECK (length(trim(endpoint)) > 0),
  p256dh text NOT NULL CHECK (length(trim(p256dh)) > 0),
  auth text NOT NULL CHECK (length(trim(auth)) > 0),
  permission_state text NOT NULL DEFAULT 'granted'
    CHECK (permission_state IN ('granted', 'denied', 'default')),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'expired', 'revoked', 'invalid')),
  device_label text NOT NULL DEFAULT '',
  is_pwa boolean NOT NULL DEFAULT false,
  user_agent_summary text NOT NULL DEFAULT '',
  rotation_token_hash text,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  last_delivered_at timestamptz,
  last_error_status integer,
  last_error_message text,
  failed_count integer NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT push_subscriptions_endpoint_unique UNIQUE (endpoint)
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_status
  ON public.push_subscriptions (user_id, status);

DROP TRIGGER IF EXISTS set_push_subscriptions_updated_at ON public.push_subscriptions;
CREATE TRIGGER set_push_subscriptions_updated_at
  BEFORE UPDATE ON public.push_subscriptions
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.push_subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.push_subscriptions TO authenticated;

-- Strict owner-only policies: neither other users nor admins can read raw endpoints/keys.
DROP POLICY IF EXISTS "push_subscriptions_select_own" ON public.push_subscriptions;
CREATE POLICY "push_subscriptions_select_own"
  ON public.push_subscriptions
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "push_subscriptions_insert_own" ON public.push_subscriptions;
CREATE POLICY "push_subscriptions_insert_own"
  ON public.push_subscriptions
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "push_subscriptions_update_own" ON public.push_subscriptions;
CREATE POLICY "push_subscriptions_update_own"
  ON public.push_subscriptions
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "push_subscriptions_delete_own" ON public.push_subscriptions;
CREATE POLICY "push_subscriptions_delete_own"
  ON public.push_subscriptions
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- 3. Logical Push Dispatches (enforces idempotency for scheduled & admin pushes)
CREATE TABLE IF NOT EXISTS public.push_dispatches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('morning_message', 'daily_affirmation', 'admin_message')),
  target_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  sender_name text NOT NULL CHECK (length(trim(sender_name)) > 0),
  title text NOT NULL CHECK (length(trim(title)) > 0),
  body text NOT NULL CHECK (length(trim(body)) > 0),
  target_url text NOT NULL DEFAULT '/',
  local_date date,
  content_key text,
  notification_id uuid REFERENCES public.notifications(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN (
      'queued',
      'attempted',
      'accepted',
      'partial',
      'failed',
      'skipped_no_subscription',
      'skipped_disabled'
    )),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_push_dispatches_user_kind_date
  ON public.push_dispatches (target_user_id, kind, local_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_push_dispatches_created_at
  ON public.push_dispatches (created_at DESC);

DROP TRIGGER IF EXISTS set_push_dispatches_updated_at ON public.push_dispatches;
CREATE TRIGGER set_push_dispatches_updated_at
  BEFORE UPDATE ON public.push_dispatches
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.push_dispatches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.push_dispatches FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.push_dispatches TO authenticated;

DROP POLICY IF EXISTS "push_dispatches_select_own_or_admin" ON public.push_dispatches;
CREATE POLICY "push_dispatches_select_own_or_admin"
  ON public.push_dispatches
  FOR SELECT
  TO authenticated
  USING (auth.uid() = target_user_id OR public.is_admin());

-- 4. Per-device Delivery Attempts (written server-side only; zero raw secrets stored)
CREATE TABLE IF NOT EXISTS public.push_delivery_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dispatch_id uuid NOT NULL REFERENCES public.push_dispatches(id) ON DELETE CASCADE,
  subscription_id uuid REFERENCES public.push_subscriptions(id) ON DELETE SET NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  attempt_number integer NOT NULL DEFAULT 1 CHECK (attempt_number >= 1),
  status text NOT NULL CHECK (status IN (
    'queued',
    'attempted',
    'accepted_by_push_service',
    'failed_retryable',
    'failed_permanent',
    'subscription_expired'
  )),
  http_status integer,
  error_code text,
  error_message text,
  attempted_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_push_delivery_attempts_dispatch
  ON public.push_delivery_attempts (dispatch_id, attempt_number DESC);

CREATE INDEX IF NOT EXISTS idx_push_delivery_attempts_user
  ON public.push_delivery_attempts (user_id, attempted_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_push_delivery_attempts_unique_device_attempt
  ON public.push_delivery_attempts (dispatch_id, subscription_id, attempt_number)
  WHERE subscription_id IS NOT NULL;

ALTER TABLE public.push_delivery_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.push_delivery_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.push_delivery_attempts TO authenticated;

DROP POLICY IF EXISTS "push_delivery_attempts_select_own_or_admin" ON public.push_delivery_attempts;
CREATE POLICY "push_delivery_attempts_select_own_or_admin"
  ON public.push_delivery_attempts
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id OR public.is_admin());

-- 5. Allow audit_logs to record audited admin direct push dispatches
ALTER TABLE public.audit_logs
  DROP CONSTRAINT IF EXISTS audit_logs_action_check;

ALTER TABLE public.audit_logs
  ADD CONSTRAINT audit_logs_action_check CHECK (action IN (
    'user_records_viewed',
    'user_data_exported',
    'affirmation_created',
    'affirmation_updated',
    'affirmation_deleted',
    'wisdom_created',
    'wisdom_updated',
    'wisdom_deleted',
    'admin_push_sent'
  ));

-- 6. Secure RPC: register or refresh the current browser's push subscription for auth.uid()
-- Rebinds the physical browser endpoint exclusively to the authenticated caller so
-- a previously signed-in account on a shared browser stops receiving pushes for it.
-- Issues a single-purpose rotationToken (stored hashed) so the Service Worker can
-- update rotated endpoints in pushsubscriptionchange even when all app tabs are closed.
CREATE OR REPLACE FUNCTION public.register_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_device_label text DEFAULT '',
  p_is_pwa boolean DEFAULT false,
  p_user_agent_summary text DEFAULT '',
  p_timezone text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  caller_id uuid := auth.uid();
  clean_endpoint text := trim(COALESCE(p_endpoint, ''));
  clean_p256dh text := trim(COALESCE(p_p256dh, ''));
  clean_auth text := trim(COALESCE(p_auth, ''));
  clean_tz text := trim(COALESCE(p_timezone, ''));
  raw_rotation_token text := encode(gen_random_bytes(32), 'hex');
  hashed_rotation_token text := encode(digest(raw_rotation_token, 'sha256'), 'hex');
  sub_row public.push_subscriptions%ROWTYPE;
BEGIN
  IF caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication is required to register push notifications'
      USING ERRCODE = '42501';
  END IF;

  IF clean_endpoint = '' OR clean_endpoint NOT LIKE 'https://%' THEN
    RAISE EXCEPTION 'A valid HTTPS push subscription endpoint is required'
      USING ERRCODE = '22023';
  END IF;

  IF clean_p256dh = '' OR clean_auth = '' THEN
    RAISE EXCEPTION 'Push subscription encryption keys are required'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.push_subscriptions (
    user_id,
    endpoint,
    p256dh,
    auth,
    permission_state,
    status,
    device_label,
    is_pwa,
    user_agent_summary,
    rotation_token_hash,
    last_seen_at,
    last_error_status,
    last_error_message,
    failed_count
  )
  VALUES (
    caller_id,
    clean_endpoint,
    clean_p256dh,
    clean_auth,
    'granted',
    'active',
    left(trim(COALESCE(p_device_label, '')), 120),
    COALESCE(p_is_pwa, false),
    left(trim(COALESCE(p_user_agent_summary, '')), 160),
    hashed_rotation_token,
    now(),
    NULL,
    NULL,
    0
  )
  ON CONFLICT (endpoint) DO UPDATE
  SET
    user_id = caller_id,
    p256dh = EXCLUDED.p256dh,
    auth = EXCLUDED.auth,
    permission_state = 'granted',
    status = 'active',
    device_label = EXCLUDED.device_label,
    is_pwa = EXCLUDED.is_pwa,
    user_agent_summary = EXCLUDED.user_agent_summary,
    rotation_token_hash = EXCLUDED.rotation_token_hash,
    last_seen_at = now(),
    last_error_status = NULL,
    last_error_message = NULL,
    failed_count = 0
  RETURNING * INTO sub_row;

  IF clean_tz <> '' AND length(clean_tz) <= 80 THEN
    INSERT INTO public.user_preferences (user_id, timezone)
    VALUES (caller_id, clean_tz)
    ON CONFLICT (user_id) DO UPDATE
    SET timezone = EXCLUDED.timezone;
  END IF;

  RETURN jsonb_build_object(
    'id', sub_row.id,
    'status', sub_row.status,
    'permissionState', sub_row.permission_state,
    'deviceLabel', sub_row.device_label,
    'isPwa', sub_row.is_pwa,
    'lastSeenAt', sub_row.last_seen_at,
    'updatedAt', sub_row.updated_at,
    'rotationToken', raw_rotation_token
  );
END;
$$;

REVOKE ALL ON FUNCTION public.register_push_subscription(text, text, text, text, boolean, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_push_subscription(text, text, text, text, boolean, text, text) TO authenticated;

-- 6b. Secure RPC: Service Worker subscription rotation (works even with no open window/JWT)
-- Requires exact knowledge of both the old HTTPS endpoint AND the SHA-256-matched rotation token.
-- Rotates the token on each use and returns zero user/account data.
CREATE OR REPLACE FUNCTION public.rotate_push_subscription(
  p_old_endpoint text,
  p_new_endpoint text,
  p_new_p256dh text,
  p_new_auth text,
  p_rotation_token text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  clean_old text := trim(COALESCE(p_old_endpoint, ''));
  clean_new text := trim(COALESCE(p_new_endpoint, ''));
  clean_p256dh text := trim(COALESCE(p_new_p256dh, ''));
  clean_auth text := trim(COALESCE(p_new_auth, ''));
  clean_token text := trim(COALESCE(p_rotation_token, ''));
  token_hash text;
  next_raw_token text := encode(gen_random_bytes(32), 'hex');
  next_hash text := encode(digest(next_raw_token, 'sha256'), 'hex');
  updated_id uuid;
BEGIN
  IF clean_old = '' OR clean_new = '' OR clean_new NOT LIKE 'https://%' OR clean_p256dh = '' OR clean_auth = '' OR clean_token = '' THEN
    RAISE EXCEPTION 'Invalid subscription rotation parameters'
      USING ERRCODE = '22023';
  END IF;

  token_hash := encode(digest(clean_token, 'sha256'), 'hex');

  UPDATE public.push_subscriptions
  SET
    endpoint = clean_new,
    p256dh = clean_p256dh,
    auth = clean_auth,
    permission_state = 'granted',
    status = 'active',
    rotation_token_hash = next_hash,
    last_seen_at = now(),
    last_error_status = NULL,
    last_error_message = NULL,
    failed_count = 0
  WHERE endpoint = clean_old
    AND rotation_token_hash = token_hash
    AND status <> 'revoked'
  RETURNING id INTO updated_id;

  IF updated_id IS NULL THEN
    RAISE EXCEPTION 'Subscription rotation token is invalid or subscription was revoked'
      USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'rotated', true,
    'rotationToken', next_raw_token
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rotate_push_subscription(text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rotate_push_subscription(text, text, text, text, text) TO anon, authenticated;

-- 7. Safe Admin RPC: check whether a target user has active push subscriptions
-- without exposing any endpoints or cryptographic keys.
CREATE OR REPLACE FUNCTION public.admin_get_user_push_status(
  p_target_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  caller_id uuid := auth.uid();
  active_cnt integer := 0;
  total_cnt integer := 0;
BEGIN
  IF caller_id IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only verified administrators can inspect recipient push availability'
      USING ERRCODE = '42501';
  END IF;

  IF p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'A target user ID is required'
      USING ERRCODE = '22023';
  END IF;

  SELECT
    count(*) FILTER (WHERE status = 'active' AND permission_state = 'granted'),
    count(*)
  INTO active_cnt, total_cnt
  FROM public.push_subscriptions
  WHERE user_id = p_target_user_id;

  RETURN jsonb_build_object(
    'hasActiveSubscription', active_cnt > 0,
    'activeDeviceCount', COALESCE(active_cnt, 0),
    'totalDeviceCount', COALESCE(total_cnt, 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_user_push_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_user_push_status(uuid) TO authenticated;
