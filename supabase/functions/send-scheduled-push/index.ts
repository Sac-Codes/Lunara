import { deliverDispatchToSubscriptions, type ActivePushSubscriptionRow } from '../_shared/dispatchRunner.ts';
import {
  FALLBACK_AFFIRMATIONS,
  MORNING_GREETING_VARIATIONS,
  selectNonRepeatingItem,
} from '../_shared/morningMessages.ts';
import {
  getLocalClock,
  isWithinDeliveryWindow,
  parseHhMmToMinutes,
} from '../_shared/scheduleUtils.ts';
import {
  CORS_HEADERS,
  createServiceRoleClient,
  getVapidConfig,
  jsonResponse,
} from '../_shared/supabaseAdmin.ts';

interface UserPushPrefsRow {
  user_id: string;
  push_morning_enabled: boolean;
  push_affirmation_enabled: boolean;
  push_morning_time: string;
  push_affirmation_time: string;
  timezone: string;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method not allowed.' }, 405);
  }

  const cronSecret = Deno.env.get('PUSH_CRON_SECRET')?.trim();
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim();
  const providedSecret = req.headers.get('x-cron-secret')?.trim() || '';
  const authHeader = req.headers.get('Authorization')?.trim() || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  const authorizedByCronSecret = Boolean(cronSecret && providedSecret && constantTimeEqual(providedSecret, cronSecret));
  const authorizedByServiceRole = Boolean(serviceRoleKey && bearerToken && constantTimeEqual(bearerToken, serviceRoleKey));

  if (!authorizedByCronSecret && !authorizedByServiceRole) {
    return jsonResponse({ ok: false, error: 'Unauthorized scheduler invocation.' }, 401);
  }

  const serviceClient = createServiceRoleClient();
  const vapid = getVapidConfig();
  const deliveryWindowMinutes = Math.max(
    15,
    Math.min(360, Number(Deno.env.get('PUSH_SCHEDULE_WINDOW_MINUTES') || '180') || 180)
  );
  const maxRetriesPerDay = 3;
  const now = new Date();

  try {
    // 1. Fetch all active, granted subscriptions
    const { data: activeSubsRaw, error: subsError } = await serviceClient
      .from('push_subscriptions')
      .select('id, user_id, endpoint, p256dh, auth, failed_count')
      .eq('status', 'active')
      .eq('permission_state', 'granted');

    if (subsError) {
      return jsonResponse({ ok: false, error: 'Failed to load active push subscriptions.' }, 500);
    }

    const activeSubs = (activeSubsRaw ?? []) as ActivePushSubscriptionRow[];
    if (activeSubs.length === 0) {
      return jsonResponse({
        ok: true,
        processedUsers: 0,
        dispatchedCount: 0,
        acceptedCount: 0,
        retriedCount: 0,
      });
    }

    const subsByUser = new Map<string, ActivePushSubscriptionRow[]>();
    for (const sub of activeSubs) {
      const list = subsByUser.get(sub.user_id) ?? [];
      list.push(sub);
      subsByUser.set(sub.user_id, list);
    }

    const userIds = Array.from(subsByUser.keys());

    const [{ data: prefsRaw, error: prefsError }, { data: affirmationsRaw }] = await Promise.all([
      serviceClient
        .from('user_preferences')
        .select(
          'user_id, push_morning_enabled, push_affirmation_enabled, push_morning_time, push_affirmation_time, timezone'
        )
        .in('user_id', userIds),
      serviceClient
        .from('affirmations')
        .select('id, text')
        .eq('status', 'published')
        .order('priority', { ascending: true }),
    ]);

    if (prefsError) {
      return jsonResponse({ ok: false, error: 'Failed to load user notification preferences.' }, 500);
    }

    const prefsByUser = new Map(
      ((prefsRaw ?? []) as UserPushPrefsRow[]).map((p) => [p.user_id, p])
    );

    const affirmationPool =
      (affirmationsRaw ?? []).length > 0
        ? (affirmationsRaw ?? []).map((a) => ({ key: String(a.id), body: String(a.text) }))
        : FALLBACK_AFFIRMATIONS;

    let dispatchedCount = 0;
    let acceptedDispatches = 0;
    let retriedCount = 0;

    for (const userId of userIds) {
      const userSubs = subsByUser.get(userId) ?? [];
      const prefs = prefsByUser.get(userId) ?? {
        user_id: userId,
        push_morning_enabled: true,
        push_affirmation_enabled: true,
        push_morning_time: '08:30',
        push_affirmation_time: '19:00',
        timezone: 'UTC',
      };

      const { localDate, minutesOfDay } = getLocalClock(prefs.timezone, now);

      const tasks: Array<{
        kind: 'morning_message' | 'daily_affirmation';
        enabled: boolean;
        targetMinutes: number;
      }> = [
        {
          kind: 'morning_message',
          enabled: prefs.push_morning_enabled,
          targetMinutes: parseHhMmToMinutes(prefs.push_morning_time, 8 * 60 + 30),
        },
        {
          kind: 'daily_affirmation',
          enabled: prefs.push_affirmation_enabled,
          targetMinutes: parseHhMmToMinutes(prefs.push_affirmation_time, 19 * 60),
        },
      ];

      for (const task of tasks) {
        if (!task.enabled) continue;
        if (!isWithinDeliveryWindow(minutesOfDay, task.targetMinutes, deliveryWindowMinutes)) continue;

        const idempotencyKey =
          task.kind === 'morning_message'
            ? `morning:${userId}:${localDate}`
            : `affirmation:${userId}:${localDate}`;

        // Check existing dispatch for this user + localDate
        const { data: existingDispatch } = await serviceClient
          .from('push_dispatches')
          .select('id, status, title, body, target_url, sender_name')
          .eq('idempotency_key', idempotencyKey)
          .maybeSingle();

        if (existingDispatch) {
          if (
            existingDispatch.status === 'accepted' ||
            existingDispatch.status === 'partial' ||
            existingDispatch.status === 'skipped_disabled'
          ) {
            continue;
          }

          // Safe retry for failed/attempted dispatches up to maxRetriesPerDay,
          // excluding any subscription that already accepted this dispatch.
          const { data: prevAttempts } = await serviceClient
            .from('push_delivery_attempts')
            .select('attempt_number, subscription_id, status')
            .eq('dispatch_id', existingDispatch.id)
            .order('attempt_number', { ascending: false });

          const attemptRows = prevAttempts ?? [];
          const acceptedSubIds = new Set(
            attemptRows
              .filter((a) => a.status === 'accepted_by_push_service' && a.subscription_id)
              .map((a) => String(a.subscription_id))
          );
          const pendingSubs = userSubs.filter((s) => !acceptedSubIds.has(s.id));
          if (pendingSubs.length === 0) {
            continue;
          }

          const maxAttempt = attemptRows.reduce(
            (max, row) => Math.max(max, Number(row.attempt_number ?? 1)),
            1
          );
          const nextAttempt = maxAttempt + 1;
          if (nextAttempt > maxRetriesPerDay) {
            continue;
          }

          retriedCount += 1;
          const retrySummary = await deliverDispatchToSubscriptions({
            serviceClient,
            dispatchId: existingDispatch.id,
            userId,
            subscriptions: pendingSubs,
            payload: {
              title: existingDispatch.title,
              body: existingDispatch.body,
              url: existingDispatch.target_url || '/',
              tag: `lunara-${task.kind}-${localDate}`,
              kind: task.kind,
              dispatchId: existingDispatch.id,
              senderName: existingDispatch.sender_name,
            },
            vapid,
            attemptNumber: nextAttempt,
            topic: `lunara-${task.kind}-${localDate}`.slice(0, 32),
          });
          if (retrySummary.acceptedCount > 0) acceptedDispatches += 1;
          continue;
        }

        // Load recent content_keys to avoid repeating messages consecutively
        const { data: recentRows } = await serviceClient
          .from('push_dispatches')
          .select('content_key')
          .eq('target_user_id', userId)
          .eq('kind', task.kind)
          .not('content_key', 'is', null)
          .order('created_at', { ascending: false })
          .limit(21);

        const recentKeys = (recentRows ?? [])
          .map((r) => r.content_key)
          .filter((k): k is string => typeof k === 'string');

        let title = '';
        let body = '';
        let contentKey = '';

        if (task.kind === 'morning_message') {
          const picked = selectNonRepeatingItem(
            MORNING_GREETING_VARIATIONS,
            recentKeys,
            `${userId}:${localDate}:morning`
          );
          title = picked.title;
          body = picked.body;
          contentKey = picked.key;
        } else {
          const picked = selectNonRepeatingItem(
            affirmationPool,
            recentKeys,
            `${userId}:${localDate}:affirmation`
          );
          title = 'A little reminder for you 🌙';
          body = picked.body;
          contentKey = picked.key;
        }

        const { data: createdDispatch, error: insertError } = await serviceClient
          .from('push_dispatches')
          .insert({
            idempotency_key: idempotencyKey,
            kind: task.kind,
            target_user_id: userId,
            actor_user_id: null,
            sender_name: 'Lunara',
            title,
            body,
            target_url: '/',
            local_date: localDate,
            content_key: contentKey,
            status: 'queued',
          })
          .select('id')
          .single();

        if (insertError || !createdDispatch) {
          // Unique constraint conflict means another concurrent scheduler run already claimed this send.
          continue;
        }

        dispatchedCount += 1;
        const summary = await deliverDispatchToSubscriptions({
          serviceClient,
          dispatchId: createdDispatch.id,
          userId,
          subscriptions: userSubs,
          payload: {
            title,
            body,
            url: '/',
            tag: `lunara-${task.kind}-${localDate}`,
            kind: task.kind,
            dispatchId: createdDispatch.id,
            senderName: 'Lunara',
          },
          vapid,
          attemptNumber: 1,
          topic: `lunara-${task.kind}-${localDate}`.slice(0, 32),
        });

        if (summary.acceptedCount > 0) {
          acceptedDispatches += 1;
        }
      }
    }

    return jsonResponse({
      ok: true,
      processedUsers: userIds.length,
      dispatchedCount,
      acceptedCount: acceptedDispatches,
      retriedCount,
    });
  } catch (err) {
    console.error('[send-scheduled-push] unexpected error', err instanceof Error ? err.message : 'unknown');
    return jsonResponse({ ok: false, error: 'Scheduler execution failed.' }, 500);
  }
});
