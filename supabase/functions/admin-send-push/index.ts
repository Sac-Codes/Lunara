import { deliverDispatchToSubscriptions, type ActivePushSubscriptionRow } from '../_shared/dispatchRunner.ts';
import {
  CORS_HEADERS,
  createServiceRoleClient,
  createUserScopedClient,
  getVapidConfig,
  jsonResponse,
} from '../_shared/supabaseAdmin.ts';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_CATEGORIES = new Set([
  'general',
  'announcement',
  'reminder',
  'update',
  'affirmation',
  'encouragement',
]);

interface AdminSendPushRequest {
  recipientUserId?: unknown;
  senderName?: unknown;
  title?: unknown;
  body?: unknown;
  category?: unknown;
  idempotencyKey?: unknown;
  sendPush?: unknown;
}

function formatAdminPushTitle(senderName: string, title: string): string {
  const cleanSender = senderName.trim();
  const cleanTitle = title.trim();
  if (!cleanSender) return cleanTitle;
  if (cleanTitle.toLowerCase().startsWith(`${cleanSender.toLowerCase()}:`)) {
    return cleanTitle;
  }
  return `${cleanSender}: ${cleanTitle}`;
}

function sanitizeSingleLineText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
}

function sanitizeMultiLineText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').trim();
}

async function buildDeduplicatedResponse(
  serviceClient: ReturnType<typeof createServiceRoleClient>,
  dispatch: { id: string; status: string; notification_id: string | null }
) {
  const { data: attempts } = await serviceClient
    .from('push_delivery_attempts')
    .select('status')
    .eq('dispatch_id', dispatch.id);

  const attemptRows = attempts ?? [];
  return jsonResponse({
    ok: true,
    deduplicated: true,
    dispatchId: dispatch.id,
    notificationId: dispatch.notification_id,
    status: dispatch.status,
    attemptedCount: attemptRows.length,
    acceptedCount: attemptRows.filter((a) => a.status === 'accepted_by_push_service').length,
    failedCount: attemptRows.filter((a) => a.status !== 'accepted_by_push_service').length,
    expiredCount: attemptRows.filter((a) => a.status === 'subscription_expired').length,
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method not allowed.' }, 405);
  }

  const authHeader = req.headers.get('Authorization')?.trim();
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return jsonResponse({ ok: false, error: 'Authentication is required.' }, 401);
  }

  try {
    const userClient = createUserScopedClient(authHeader);
    const {
      data: { user: caller },
      error: authError,
    } = await userClient.auth.getUser();

    if (authError || !caller) {
      return jsonResponse({ ok: false, error: 'Invalid or expired session.' }, 401);
    }

    const serviceClient = createServiceRoleClient();

    // Server-side authoritative admin role verification
    const { data: roleRow, error: roleError } = await serviceClient
      .from('user_roles')
      .select('role')
      .eq('user_id', caller.id)
      .maybeSingle();

    if (roleError || roleRow?.role !== 'admin') {
      return jsonResponse(
        { ok: false, error: 'Only verified administrators can send admin notifications.' },
        403
      );
    }

    const rawBody = (await req.json().catch(() => null)) as AdminSendPushRequest | null;
    if (!rawBody || typeof rawBody !== 'object') {
      return jsonResponse({ ok: false, error: 'Invalid request payload.' }, 400);
    }

    const recipientUserId =
      typeof rawBody.recipientUserId === 'string' ? rawBody.recipientUserId.trim() : '';
    const senderName = sanitizeSingleLineText(rawBody.senderName);
    const title = sanitizeSingleLineText(rawBody.title);
    const body = sanitizeMultiLineText(rawBody.body);
    const category =
      typeof rawBody.category === 'string' && VALID_CATEGORIES.has(rawBody.category)
        ? rawBody.category
        : 'general';
    const rawIdempotency = sanitizeSingleLineText(rawBody.idempotencyKey);
    const sendPush = rawBody.sendPush !== false;

    if (!UUID_PATTERN.test(recipientUserId)) {
      return jsonResponse({ ok: false, error: 'A valid recipient user ID is required.' }, 400);
    }
    if (!senderName || senderName.length > 60) {
      return jsonResponse(
        { ok: false, error: 'Sender display name must be between 1 and 60 characters.' },
        400
      );
    }
    if (!title || title.length > 120) {
      return jsonResponse(
        { ok: false, error: 'Notification title must be between 1 and 120 characters.' },
        400
      );
    }
    if (!body || body.length > 500) {
      return jsonResponse(
        { ok: false, error: 'Message body must be between 1 and 500 characters.' },
        400
      );
    }
    if (rawIdempotency.length < 8 || rawIdempotency.length > 100 || /\s/.test(rawIdempotency)) {
      return jsonResponse(
        { ok: false, error: 'A valid idempotency key is required for safe delivery.' },
        400
      );
    }

    const idempotencyKey = `admin:${rawIdempotency}`;

    // Verify recipient exists
    const { data: recipientProfile, error: profileError } = await serviceClient
      .from('profiles')
      .select('id')
      .eq('id', recipientUserId)
      .maybeSingle();

    if (profileError || !recipientProfile) {
      return jsonResponse({ ok: false, error: 'Selected recipient account was not found.' }, 404);
    }

    // 1. Atomically claim idempotency lock FIRST via push_dispatches UNIQUE constraint
    const { data: existingDispatch } = await serviceClient
      .from('push_dispatches')
      .select('id, status, notification_id')
      .eq('idempotency_key', idempotencyKey)
      .maybeSingle();

    if (existingDispatch) {
      return await buildDeduplicatedResponse(serviceClient, existingDispatch);
    }

    const { data: dispatchRow, error: dispatchError } = await serviceClient
      .from('push_dispatches')
      .insert({
        idempotency_key: idempotencyKey,
        kind: 'admin_message',
        target_user_id: recipientUserId,
        actor_user_id: caller.id,
        sender_name: senderName,
        title,
        body,
        target_url: '/notifications',
        notification_id: null,
        status: 'queued',
      })
      .select('id')
      .single();

    if (dispatchError) {
      if (dispatchError.code === '23505') {
        const { data: concurrentDispatch } = await serviceClient
          .from('push_dispatches')
          .select('id, status, notification_id')
          .eq('idempotency_key', idempotencyKey)
          .maybeSingle();
        if (concurrentDispatch) {
          return await buildDeduplicatedResponse(serviceClient, concurrentDispatch);
        }
      }
      return jsonResponse({ ok: false, error: 'Could not initialize push dispatch.' }, 500);
    }

    if (!dispatchRow) {
      return jsonResponse({ ok: false, error: 'Could not initialize push dispatch.' }, 500);
    }

    // 2. Insert in-app notification row for recipient's Inbox and link it to dispatch
    const { data: notificationRow, error: notifError } = await serviceClient
      .from('notifications')
      .insert({
        user_id: recipientUserId,
        title,
        message: body,
        category,
        sender: senderName,
      })
      .select('id')
      .single();

    if (notifError || !notificationRow) {
      await serviceClient
        .from('push_dispatches')
        .update({ status: 'failed' })
        .eq('id', dispatchRow.id);
      return jsonResponse({ ok: false, error: 'Could not save notification record.' }, 500);
    }

    await serviceClient
      .from('push_dispatches')
      .update({ notification_id: notificationRow.id })
      .eq('id', dispatchRow.id);

    // 3. Record audited admin action
    await serviceClient.from('audit_logs').insert({
      actor_user_id: caller.id,
      actor_role: 'admin',
      action: 'admin_push_sent',
      target_user_id: recipientUserId,
      resource_type: 'push_dispatch',
      resource_id: dispatchRow.id,
      metadata: {
        senderName,
        category,
        sendPush,
      },
    });

    if (!sendPush) {
      await serviceClient
        .from('push_dispatches')
        .update({ status: 'skipped_disabled' })
        .eq('id', dispatchRow.id);

      return jsonResponse({
        ok: true,
        deduplicated: false,
        dispatchId: dispatchRow.id,
        notificationId: notificationRow.id,
        status: 'skipped_disabled',
        attemptedCount: 0,
        acceptedCount: 0,
        failedCount: 0,
        expiredCount: 0,
      });
    }

    // 4. Query active device subscriptions for recipient.
    // IMPORTANT: Never filter admin messages by morning_message or daily_affirmation preferences.
    const { data: subscriptionRows, error: subError } = await serviceClient
      .from('push_subscriptions')
      .select('id, user_id, endpoint, p256dh, auth, failed_count')
      .eq('user_id', recipientUserId)
      .eq('status', 'active')
      .eq('permission_state', 'granted');

    if (subError) {
      return jsonResponse({ ok: false, error: 'Could not retrieve recipient subscriptions.' }, 500);
    }

    const subscriptions = (subscriptionRows ?? []) as ActivePushSubscriptionRow[];
    const vapid = getVapidConfig();

    const summary = await deliverDispatchToSubscriptions({
      serviceClient,
      dispatchId: dispatchRow.id,
      userId: recipientUserId,
      subscriptions,
      payload: {
        title: formatAdminPushTitle(senderName, title),
        body,
        url: '/notifications',
        tag: `lunara-admin-${dispatchRow.id}`,
        kind: 'admin_message',
        dispatchId: dispatchRow.id,
        senderName,
      },
      vapid,
      urgency: 'high',
    });

    return jsonResponse({
      ok: true,
      deduplicated: false,
      dispatchId: dispatchRow.id,
      notificationId: notificationRow.id,
      ...summary,
    });
  } catch (err) {
    console.error('[admin-send-push] unexpected error', err instanceof Error ? err.message : 'unknown');
    return jsonResponse({ ok: false, error: 'Push delivery failed unexpectedly.' }, 500);
  }
});
