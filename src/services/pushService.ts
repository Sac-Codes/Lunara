import {
  clearSwPushMetadata,
  writeSwPushMetadata,
} from '../lib/swPushMetadata';
import type { Database } from '../types/database';
import type {
  AdminPushDeliveryResult,
  DeviceNotificationStatus,
  NotificationCategory,
  PushSubscriptionSummary,
} from '../types/lunara';
import {
  fail,
  mapSupabaseError,
  ok,
  requireAuthenticatedClient,
  type ServiceResult,
} from './serviceHelpers';

type PushSubRow = Database['public']['Tables']['push_subscriptions']['Row'];

export interface DevicePushStatusSnapshot {
  status: DeviceNotificationStatus;
  reason: string;
  activeDevices: PushSubscriptionSummary[];
  currentDeviceRegistered: boolean;
  canSubscribe: boolean;
  isIOSNeedsInstall: boolean;
}

const VAPID_PUBLIC_KEY = (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined)?.trim() ?? '';
const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim().replace(/\/+$/, '') ?? '';
const SUPABASE_PUBLISHABLE_KEY =
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim() ?? '';

async function persistSwMetadataFromRpc(endpoint: string, rpcData: unknown): Promise<void> {
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY || !VAPID_PUBLIC_KEY) return;
  if (!rpcData || typeof rpcData !== 'object') return;
  const token = (rpcData as { rotationToken?: unknown }).rotationToken;
  if (typeof token !== 'string' || !token) return;
  await writeSwPushMetadata({
    supabaseUrl: SUPABASE_URL,
    supabaseAnonKey: SUPABASE_PUBLISHABLE_KEY,
    vapidPublicKey: VAPID_PUBLIC_KEY,
    endpoint,
    rotationToken: token,
  });
}

function mapSubscriptionSummary(row: PushSubRow): PushSubscriptionSummary {
  return {
    id: row.id,
    deviceLabel: row.device_label || 'Browser device',
    isPwa: row.is_pwa,
    status: row.status,
    permissionState: row.permission_state,
    lastSeenAt: row.last_seen_at,
    lastDeliveredAt: row.last_delivered_at,
    updatedAt: row.updated_at,
  };
}

export function detectBrowserTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz && tz.trim() ? tz.trim() : 'UTC';
  } catch {
    return 'UTC';
  }
}

function detectIsInstalledPWA(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return (
      window.matchMedia?.('(display-mode: standalone)').matches === true ||
      window.matchMedia?.('(display-mode: minimal-ui)').matches === true ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true ||
      document.referrer.startsWith('android-app://')
    );
  } catch {
    return false;
  }
}

function detectDeviceLabel(isPwa: boolean): { label: string; uaSummary: string } {
  if (typeof navigator === 'undefined') {
    return { label: 'Browser device', uaSummary: '' };
  }
  const ua = navigator.userAgent || '';
  const os = /Android/i.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/i.test(ua)
      ? 'iOS'
      : /Windows/i.test(ua)
        ? 'Windows'
        : /Mac OS X|Macintosh/i.test(ua)
          ? 'macOS'
          : /Linux/i.test(ua)
            ? 'Linux'
            : 'Device';

  const browser = /Edg\//i.test(ua)
    ? 'Edge'
    : /Chrome\//i.test(ua) && !/Edg\//i.test(ua)
      ? 'Chrome'
      : /Firefox\//i.test(ua)
        ? 'Firefox'
        : /Safari\//i.test(ua) && !/Chrome\//i.test(ua)
          ? 'Safari'
          : 'Browser';

  const prefix = isPwa ? 'Lunara PWA' : browser;
  return {
    label: `${prefix} · ${os}`,
    uaSummary: `${browser}/${os}`.slice(0, 160),
  };
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function arrayBuffersEqual(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return false;
  const viewA = new Uint8Array(a);
  if (viewA.length !== b.length) return false;
  for (let i = 0; i < viewA.length; i++) {
    if (viewA[i] !== b[i]) return false;
  }
  return true;
}

export function getBrowserPushCapability(): {
  supported: boolean;
  vapidConfigured: boolean;
  isIOSNeedsInstall: boolean;
  reason: string;
} {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      supported: false,
      vapidConfigured: Boolean(VAPID_PUBLIC_KEY),
      isIOSNeedsInstall: false,
      reason: 'Notifications are unavailable outside a browser context.',
    };
  }

  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const isStandalone = detectIsInstalledPWA();

  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    if (isIOS && !isStandalone) {
      return {
        supported: false,
        vapidConfigured: Boolean(VAPID_PUBLIC_KEY),
        isIOSNeedsInstall: true,
        reason: 'On iPhone and iPad, install Lunara to your Home Screen first to enable device notifications.',
      };
    }
    return {
      supported: false,
      vapidConfigured: Boolean(VAPID_PUBLIC_KEY),
      isIOSNeedsInstall: false,
      reason: 'This browser or device does not support Web Push notifications.',
    };
  }

  if (!window.isSecureContext) {
    return {
      supported: false,
      vapidConfigured: Boolean(VAPID_PUBLIC_KEY),
      isIOSNeedsInstall: false,
      reason: 'Device push notifications require a secure HTTPS connection.',
    };
  }

  if (!VAPID_PUBLIC_KEY) {
    return {
      supported: true,
      vapidConfigured: false,
      isIOSNeedsInstall: false,
      reason: 'Push notification keys are not configured for this deployment yet.',
    };
  }

  return {
    supported: true,
    vapidConfigured: true,
    isIOSNeedsInstall: false,
    reason: '',
  };
}

async function getReadyRegistration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration();
  if (!existing) {
    await navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
  }
  return await navigator.serviceWorker.ready;
}

function extractSubscriptionKeys(sub: PushSubscription): {
  endpoint: string;
  p256dh: string;
  auth: string;
} | null {
  const json = sub.toJSON();
  const endpoint = (json.endpoint || sub.endpoint || '').trim();
  const p256dh = json.keys?.p256dh?.trim() || '';
  const auth = json.keys?.auth?.trim() || '';
  if (!endpoint || !p256dh || !auth) return null;
  return { endpoint, p256dh, auth };
}

export const pushService = {
  async listOwnSubscriptions(): Promise<ServiceResult<PushSubscriptionSummary[]>> {
    const auth = await requireAuthenticatedClient();
    if (!auth.ok) return auth;

    const { client, userId } = auth.data;
    const { data, error } = await client
      .from('push_subscriptions')
      .select('*')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false });

    if (error) return mapSupabaseError(error);
    return ok((data ?? []).map(mapSubscriptionSummary));
  },

  async getDevicePushStatus(): Promise<ServiceResult<DevicePushStatusSnapshot>> {
    const capability = getBrowserPushCapability();
    if (!capability.supported) {
      return ok({
        status: 'unsupported',
        reason: capability.reason,
        activeDevices: [],
        currentDeviceRegistered: false,
        canSubscribe: false,
        isIOSNeedsInstall: capability.isIOSNeedsInstall,
      });
    }

    if (!capability.vapidConfigured) {
      return ok({
        status: 'needs_attention',
        reason: capability.reason,
        activeDevices: [],
        currentDeviceRegistered: false,
        canSubscribe: false,
        isIOSNeedsInstall: false,
      });
    }

    const permission = window.Notification.permission;
    const auth = await requireAuthenticatedClient();
    if (!auth.ok) return auth;

    const { client, userId } = auth.data;
    const { data: ownRows, error: rowsError } = await client
      .from('push_subscriptions')
      .select('*')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false });

    if (rowsError) return mapSupabaseError(rowsError);

    const rows = ownRows ?? [];
    const activeDevices = rows
      .filter((r) => r.status === 'active' && r.permission_state === 'granted')
      .map(mapSubscriptionSummary);

    if (permission === 'denied') {
      return ok({
        status: 'permission_denied',
        reason:
          'Notifications are blocked in your browser or device settings. Allow notifications for Lunara in site settings to enable delivery.',
        activeDevices,
        currentDeviceRegistered: false,
        canSubscribe: false,
        isIOSNeedsInstall: false,
      });
    }

    if (permission === 'default') {
      return ok({
        status: 'not_enabled',
        reason: 'Turn on device notifications below to receive gentle reminders or direct notes even when Lunara is closed.',
        activeDevices,
        currentDeviceRegistered: false,
        canSubscribe: true,
        isIOSNeedsInstall: false,
      });
    }

    // Permission is 'granted' — inspect current browser PushSubscription and server record
    try {
      const registration = await getReadyRegistration();
      const browserSub = await registration.pushManager.getSubscription();

      if (!browserSub) {
        return ok({
          status: activeDevices.length > 0 ? 'needs_attention' : 'not_enabled',
          reason:
            activeDevices.length > 0
              ? 'Browser permission is granted, but this device does not have an active push registration yet.'
              : 'Permission is granted, but this device is not subscribed yet.',
          activeDevices,
          currentDeviceRegistered: false,
          canSubscribe: true,
          isIOSNeedsInstall: false,
        });
      }

      const expectedKeyBytes = urlBase64ToUint8Array(VAPID_PUBLIC_KEY);
      const vapidMatches = arrayBuffersEqual(
        browserSub.options?.applicationServerKey,
        expectedKeyBytes
      );
      if (!vapidMatches) {
        return ok({
          status: 'needs_attention',
          reason: 'This device subscription needs a quick refresh to match the current notification keys.',
          activeDevices,
          currentDeviceRegistered: false,
          canSubscribe: true,
          isIOSNeedsInstall: false,
        });
      }

      const matchingRow = rows.find((r) => r.endpoint === browserSub.endpoint);
      if (!matchingRow) {
        return ok({
          status: 'not_enabled',
          reason: 'Browser permission is granted. Enable notifications to link this device to your Lunara account.',
          activeDevices,
          currentDeviceRegistered: false,
          canSubscribe: true,
          isIOSNeedsInstall: false,
        });
      }

      if (matchingRow.status !== 'active') {
        return ok({
          status: 'needs_attention',
          reason:
            matchingRow.status === 'expired'
              ? 'Your previous push registration expired and needs to be reconnected.'
              : 'This device subscription is paused and needs to be re-enabled.',
          activeDevices,
          currentDeviceRegistered: false,
          canSubscribe: true,
          isIOSNeedsInstall: false,
        });
      }

      return ok({
        status: 'enabled',
        reason: 'Device notifications are active on this device.',
        activeDevices,
        currentDeviceRegistered: true,
        canSubscribe: true,
        isIOSNeedsInstall: false,
      });
    } catch {
      return ok({
        status: 'needs_attention',
        reason: 'Unable to verify the service worker push registration on this browser.',
        activeDevices,
        currentDeviceRegistered: false,
        canSubscribe: true,
        isIOSNeedsInstall: false,
      });
    }
  },

  async enableDevicePush(): Promise<ServiceResult<DevicePushStatusSnapshot>> {
    const capability = getBrowserPushCapability();
    if (!capability.supported) {
      return fail('VALIDATION_ERROR', capability.reason);
    }
    if (!capability.vapidConfigured) {
      return fail('NOT_CONFIGURED', capability.reason);
    }

    const auth = await requireAuthenticatedClient();
    if (!auth.ok) return auth;

    let permission = window.Notification.permission;
    if (permission === 'default') {
      permission = await window.Notification.requestPermission();
    }

    if (permission === 'denied') {
      return this.getDevicePushStatus();
    }

    if (permission !== 'granted') {
      return this.getDevicePushStatus();
    }

    try {
      const registration = await getReadyRegistration();
      const applicationServerKey = urlBase64ToUint8Array(VAPID_PUBLIC_KEY);
      let browserSub = await registration.pushManager.getSubscription();

      if (
        browserSub &&
        !arrayBuffersEqual(browserSub.options?.applicationServerKey, applicationServerKey)
      ) {
        await browserSub.unsubscribe().catch(() => false);
        browserSub = null;
      }

      if (!browserSub) {
        browserSub = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: applicationServerKey.slice().buffer,
        });
      }

      const keys = extractSubscriptionKeys(browserSub);
      if (!keys) {
        return fail('DATABASE_ERROR', 'The browser did not return valid push encryption keys.');
      }

      const isPwa = detectIsInstalledPWA();
      const { label, uaSummary } = detectDeviceLabel(isPwa);
      const timezone = detectBrowserTimezone();

      const { data: rpcData, error } = await auth.data.client.rpc('register_push_subscription', {
        p_endpoint: keys.endpoint,
        p_p256dh: keys.p256dh,
        p_auth: keys.auth,
        p_device_label: label,
        p_is_pwa: isPwa,
        p_user_agent_summary: uaSummary,
        p_timezone: timezone,
      });

      if (error) return mapSupabaseError(error);
      await persistSwMetadataFromRpc(keys.endpoint, rpcData);
      return this.getDevicePushStatus();
    } catch (err) {
      return fail(
        'DATABASE_ERROR',
        err instanceof Error
          ? err.message
          : 'Could not enable push notifications on this device.'
      );
    }
  },

  async disableCurrentDevicePush(): Promise<ServiceResult<DevicePushStatusSnapshot>> {
    const auth = await requireAuthenticatedClient();
    if (!auth.ok) return auth;

    try {
      await clearSwPushMetadata();
      if ('serviceWorker' in navigator) {
        const registration = await navigator.serviceWorker.getRegistration();
        const browserSub = registration
          ? await registration.pushManager.getSubscription().catch(() => null)
          : null;

        if (browserSub) {
          const endpoint = browserSub.endpoint;
          await browserSub.unsubscribe().catch(() => false);
          await auth.data.client
            .from('push_subscriptions')
            .update({ status: 'revoked', rotation_token_hash: null })
            .eq('user_id', auth.data.userId)
            .eq('endpoint', endpoint);
        }
      }
    } catch {
      // Proceed to re-check current status even if browser unsubscribe failed
    }

    return this.getDevicePushStatus();
  },

  async clearLocalSwMetadata(): Promise<void> {
    await clearSwPushMetadata();
  },

  async syncUserTimezoneIfNeeded(knownServerTimezone?: string): Promise<string | null> {
    const auth = await requireAuthenticatedClient();
    if (!auth.ok) return null;

    const currentTz = detectBrowserTimezone();
    if (!currentTz) return knownServerTimezone ?? null;

    const shouldUpdate =
      !knownServerTimezone ||
      (knownServerTimezone === 'UTC' && currentTz !== 'UTC') ||
      knownServerTimezone !== currentTz;

    if (shouldUpdate) {
      try {
        await auth.data.client
          .from('user_preferences')
          .upsert({ user_id: auth.data.userId, timezone: currentTz }, { onConflict: 'user_id' });
      } catch {
        return knownServerTimezone ?? null;
      }
    }

    return currentTz;
  },

  async syncExistingDevicePushIfGranted(knownServerTimezone?: string): Promise<void> {
    await this.syncUserTimezoneIfNeeded(knownServerTimezone);

    const capability = getBrowserPushCapability();
    if (!capability.supported || !capability.vapidConfigured) return;

    const auth = await requireAuthenticatedClient();
    if (!auth.ok) return;

    const currentTz = detectBrowserTimezone();

    try {
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration) return;

      const browserSub = await registration.pushManager.getSubscription().catch(() => null);
      if (!browserSub) return;

      const permission = window.Notification.permission;
      if (permission === 'denied') {
        await auth.data.client
          .from('push_subscriptions')
          .update({ permission_state: 'denied', status: 'revoked' })
          .eq('user_id', auth.data.userId)
          .eq('endpoint', browserSub.endpoint);
        return;
      }

      if (permission !== 'granted') return;

      // Only silently refresh if THIS authenticated user already registered this device.
      const { data: existingOwnRow } = await auth.data.client
        .from('push_subscriptions')
        .select('id, status')
        .eq('user_id', auth.data.userId)
        .eq('endpoint', browserSub.endpoint)
        .maybeSingle();

      if (!existingOwnRow || existingOwnRow.status !== 'active') {
        return;
      }

      const applicationServerKey = urlBase64ToUint8Array(VAPID_PUBLIC_KEY);
      let activeSub = browserSub;
      if (!arrayBuffersEqual(activeSub.options?.applicationServerKey, applicationServerKey)) {
        await activeSub.unsubscribe().catch(() => false);
        activeSub = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: applicationServerKey.slice().buffer,
        });
      }

      const keys = extractSubscriptionKeys(activeSub);
      if (!keys) return;

      const isPwa = detectIsInstalledPWA();
      const { label, uaSummary } = detectDeviceLabel(isPwa);

      const { data: rpcData, error: rpcError } = await auth.data.client.rpc(
        'register_push_subscription',
        {
          p_endpoint: keys.endpoint,
          p_p256dh: keys.p256dh,
          p_auth: keys.auth,
          p_device_label: label,
          p_is_pwa: isPwa,
          p_user_agent_summary: uaSummary,
          p_timezone: currentTz,
        }
      );
      if (!rpcError) {
        await persistSwMetadataFromRpc(keys.endpoint, rpcData);
      }
    } catch {
      // Silent background sync never surfaces intrusive prompts or errors on startup
    }
  },

  async sendAdminDirectPush(input: {
    recipientUserId: string;
    senderName: string;
    title: string;
    body: string;
    category: NotificationCategory;
    idempotencyKey: string;
    sendPush: boolean;
  }): Promise<ServiceResult<AdminPushDeliveryResult>> {
    const auth = await requireAuthenticatedClient();
    if (!auth.ok) return auth;

    const { data, error } = await auth.data.client.functions.invoke('admin-send-push', {
      body: input,
    });

    if (error) {
      let message = error.message || 'Could not send admin push notification.';
      const context = (error as { context?: Response }).context;
      if (context && typeof context.json === 'function') {
        const errBody = (await context.json().catch(() => null)) as { error?: string } | null;
        if (errBody?.error) message = errBody.error;
      }
      return fail('DATABASE_ERROR', message);
    }

    const parsed = data as ({ ok?: boolean; error?: string } & Partial<AdminPushDeliveryResult>) | null;
    if (!parsed || !parsed.ok || !parsed.dispatchId || !parsed.status) {
      return fail('DATABASE_ERROR', parsed?.error || 'Unexpected response from push service.');
    }

    return ok({
      dispatchId: parsed.dispatchId,
      notificationId: parsed.notificationId || '',
      deduplicated: Boolean(parsed.deduplicated),
      status: parsed.status,
      attemptedCount: parsed.attemptedCount ?? 0,
      acceptedCount: parsed.acceptedCount ?? 0,
      failedCount: parsed.failedCount ?? 0,
      expiredCount: parsed.expiredCount ?? 0,
    });
  },
};
