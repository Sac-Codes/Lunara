import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';
import {
  sendWebPush,
  type PushNotificationPayload,
  type VapidConfig,
  type WebPushSubscriptionKeys,
} from './webPush.ts';

export interface ActivePushSubscriptionRow extends WebPushSubscriptionKeys {
  id: string;
  user_id: string;
  failed_count: number;
}

export interface DispatchExecutionSummary {
  status: 'accepted' | 'partial' | 'failed' | 'skipped_no_subscription';
  attemptedCount: number;
  acceptedCount: number;
  failedCount: number;
  expiredCount: number;
}

export async function deliverDispatchToSubscriptions(params: {
  serviceClient: SupabaseClient;
  dispatchId: string;
  userId: string;
  subscriptions: ActivePushSubscriptionRow[];
  payload: PushNotificationPayload;
  vapid: VapidConfig;
  attemptNumber?: number;
  topic?: string;
  urgency?: 'very-low' | 'low' | 'normal' | 'high';
}): Promise<DispatchExecutionSummary> {
  const {
    serviceClient,
    dispatchId,
    userId,
    subscriptions,
    payload,
    vapid,
    attemptNumber = 1,
    topic,
    urgency = 'normal',
  } = params;

  if (subscriptions.length === 0) {
    await serviceClient
      .from('push_dispatches')
      .update({ status: 'skipped_no_subscription' })
      .eq('id', dispatchId);

    return {
      status: 'skipped_no_subscription',
      attemptedCount: 0,
      acceptedCount: 0,
      failedCount: 0,
      expiredCount: 0,
    };
  }

  await serviceClient
    .from('push_dispatches')
    .update({ status: 'attempted' })
    .eq('id', dispatchId);

  const nowIso = new Date().toISOString();
  let acceptedCount = 0;
  let failedCount = 0;
  let expiredCount = 0;

  await Promise.all(
    subscriptions.map(async (sub) => {
      const outcome = await sendWebPush(sub, payload, vapid, { topic, urgency });

      await serviceClient.from('push_delivery_attempts').insert({
        dispatch_id: dispatchId,
        subscription_id: sub.id,
        user_id: userId,
        attempt_number: attemptNumber,
        status: outcome.status,
        http_status: outcome.httpStatus,
        error_code: outcome.errorCode,
        error_message: outcome.errorMessage,
        attempted_at: nowIso,
        accepted_at: outcome.status === 'accepted_by_push_service' ? nowIso : null,
      });

      if (outcome.status === 'accepted_by_push_service') {
        acceptedCount += 1;
        await serviceClient
          .from('push_subscriptions')
          .update({
            last_delivered_at: nowIso,
            last_error_status: null,
            last_error_message: null,
            failed_count: 0,
          })
          .eq('id', sub.id);
      } else if (outcome.status === 'subscription_expired') {
        expiredCount += 1;
        failedCount += 1;
        await serviceClient
          .from('push_subscriptions')
          .update({
            status: 'expired',
            last_error_status: outcome.httpStatus,
            last_error_message: outcome.errorMessage,
            failed_count: sub.failed_count + 1,
          })
          .eq('id', sub.id);
      } else if (outcome.status === 'failed_permanent') {
        failedCount += 1;
        await serviceClient
          .from('push_subscriptions')
          .update({
            status: 'invalid',
            last_error_status: outcome.httpStatus,
            last_error_message: outcome.errorMessage,
            failed_count: sub.failed_count + 1,
          })
          .eq('id', sub.id);
      } else {
        failedCount += 1;
        const nextFailedCount = sub.failed_count + 1;
        await serviceClient
          .from('push_subscriptions')
          .update({
            status: nextFailedCount >= 10 ? 'invalid' : 'active',
            last_error_status: outcome.httpStatus,
            last_error_message: outcome.errorMessage,
            failed_count: nextFailedCount,
          })
          .eq('id', sub.id);
      }
    })
  );

  const finalStatus: DispatchExecutionSummary['status'] =
    acceptedCount === subscriptions.length
      ? 'accepted'
      : acceptedCount > 0
        ? 'partial'
        : 'failed';

  await serviceClient
    .from('push_dispatches')
    .update({ status: finalStatus })
    .eq('id', dispatchId);

  return {
    status: finalStatus,
    attemptedCount: subscriptions.length,
    acceptedCount,
    failedCount,
    expiredCount,
  };
}
