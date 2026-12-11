import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';
import { readSwPushMetadata, writeSwPushMetadata } from './lib/swPushMetadata';

interface SwPushEvent extends Event {
  data: {
    json(): unknown;
    text(): string;
  } | null;
  waitUntil(promise: Promise<unknown>): void;
}

interface SwNotificationEvent extends Event {
  notification: Notification & {
    data?: {
      url?: string;
      dispatchId?: string;
      kind?: string;
    };
  };
  waitUntil(promise: Promise<unknown>): void;
}

interface SwPushSubscriptionChangeEvent extends Event {
  oldSubscription?: PushSubscription;
  newSubscription?: PushSubscription;
  waitUntil(promise: Promise<unknown>): void;
}

interface SwWindowClient {
  url: string;
  focus(): Promise<SwWindowClient>;
  navigate?(url: string): Promise<SwWindowClient | null>;
  postMessage(message: unknown): void;
}

interface LunaraServiceWorkerScope {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
  location: Location;
  registration: ServiceWorkerRegistration;
  skipWaiting(): Promise<void>;
  clients: {
    matchAll(options?: { type?: 'window' | 'worker' | 'sharedworker' | 'all'; includeUncontrolled?: boolean }): Promise<SwWindowClient[]>;
    openWindow(url: string): Promise<SwWindowClient | null>;
  };
  addEventListener(type: string, listener: (event: Event) => void): void;
}

declare const self: LunaraServiceWorkerScope;

void self.skipWaiting();
clientsClaim();

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// SPA navigation fallback (preserves offline routing)
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html')));

// Google Fonts runtime caching (preserved from Workbox config)
registerRoute(
  ({ url }) => /^https:\/\/fonts\.googleapis\.com\/.*/i.test(url.href),
  new CacheFirst({
    cacheName: 'google-fonts-cache',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 10,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
      new CacheableResponsePlugin({
        statuses: [0, 200],
      }),
    ],
  })
);

registerRoute(
  ({ url }) => /^https:\/\/fonts\.gstatic\.com\/.*/i.test(url.href),
  new CacheFirst({
    cacheName: 'gstatic-fonts-cache',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 10,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
      new CacheableResponsePlugin({
        statuses: [0, 200],
      }),
    ],
  })
);

self.addEventListener('message', (event) => {
  const data = (event as MessageEvent).data as { type?: string } | null;
  if (data?.type === 'SKIP_WAITING') {
    void self.skipWaiting();
  }
});

interface ParsedPushPayload {
  title?: unknown;
  body?: unknown;
  tag?: unknown;
  url?: unknown;
  kind?: unknown;
  dispatchId?: unknown;
}

function sanitizeInternalRoute(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string') return '/';
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return '/';
  }
  return trimmed;
}

self.addEventListener('push', (rawEvent) => {
  const event = rawEvent as SwPushEvent;

  let title = 'Lunara';
  let body = 'You have a quiet update waiting in Lunara.';
  let tag = 'lunara-notification';
  let url = '/';
  let dispatchId: string | undefined;
  let kind: string | undefined;

  if (event.data) {
    try {
      const parsed = event.data.json() as ParsedPushPayload | null;
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.title === 'string' && parsed.title.trim()) {
          title = parsed.title.trim();
        }
        if (typeof parsed.body === 'string' && parsed.body.trim()) {
          body = parsed.body.trim();
        }
        if (typeof parsed.tag === 'string' && parsed.tag.trim()) {
          tag = parsed.tag.trim();
        }
        url = sanitizeInternalRoute(parsed.url);
        if (typeof parsed.dispatchId === 'string') dispatchId = parsed.dispatchId;
        if (typeof parsed.kind === 'string') kind = parsed.kind;
      }
    } catch {
      const fallbackText = event.data.text();
      if (fallbackText && fallbackText.trim()) {
        body = fallbackText.trim();
      }
    }
  }

  const options: NotificationOptions & { renotify?: boolean } = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag,
    renotify: false,
    data: {
      url,
      dispatchId,
      kind,
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (rawEvent) => {
  const event = rawEvent as SwNotificationEvent;
  event.notification.close();

  const targetPath = sanitizeInternalRoute(event.notification.data?.url);
  const targetUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      for (const client of clients) {
        if (!client.url.startsWith(self.location.origin)) continue;
        if (client.navigate && client.url !== targetUrl) {
          try {
            await client.navigate(targetUrl);
          } catch {
            // Focus existing client even if navigate rejects
          }
        }
        await client.focus();
        return;
      }

      await self.clients.openWindow(targetUrl);
    })()
  );
});

function urlBase64ToArrayBuffer(base64String: string): ArrayBuffer {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    bytes[i] = raw.charCodeAt(i);
  }
  return bytes.slice().buffer;
}

self.addEventListener('pushsubscriptionchange', (rawEvent) => {
  const event = rawEvent as SwPushSubscriptionChangeEvent;

  event.waitUntil(
    (async () => {
      try {
        const meta = await readSwPushMetadata();
        const applicationServerKey =
          event.oldSubscription?.options?.applicationServerKey ??
          (meta?.vapidPublicKey ? urlBase64ToArrayBuffer(meta.vapidPublicKey) : undefined);

        let subscription = event.newSubscription ?? null;
        if (!subscription && applicationServerKey) {
          subscription = await self.registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey,
          });
        }

        if (subscription && meta?.supabaseUrl && meta.supabaseAnonKey && meta.rotationToken) {
          const json = subscription.toJSON();
          const newEndpoint = (json.endpoint || subscription.endpoint || '').trim();
          const newP256dh = json.keys?.p256dh?.trim() || '';
          const newAuth = json.keys?.auth?.trim() || '';
          const oldEndpoint = event.oldSubscription?.endpoint?.trim() || meta.endpoint;

          if (newEndpoint && newP256dh && newAuth && oldEndpoint) {
            const isNewPublishableKey =
              meta.supabaseAnonKey.startsWith('sb_publishable_') ||
              meta.supabaseAnonKey.startsWith('sb_secret_');
            const rpcHeaders: Record<string, string> = {
              'Content-Type': 'application/json',
              apikey: meta.supabaseAnonKey,
            };
            if (!isNewPublishableKey) {
              rpcHeaders['Authorization'] = `Bearer ${meta.supabaseAnonKey}`;
            }

            const response = await fetch(`${meta.supabaseUrl}/rest/v1/rpc/rotate_push_subscription`, {
              method: 'POST',
              headers: rpcHeaders,
              body: JSON.stringify({
                p_old_endpoint: oldEndpoint,
                p_new_endpoint: newEndpoint,
                p_new_p256dh: newP256dh,
                p_new_auth: newAuth,
                p_rotation_token: meta.rotationToken,
              }),
            });

            if (response.ok) {
              const body = (await response.json().catch(() => null)) as {
                rotated?: boolean;
                rotationToken?: string;
              } | null;
              if (body?.rotated && body.rotationToken) {
                await writeSwPushMetadata({
                  supabaseUrl: meta.supabaseUrl,
                  supabaseAnonKey: meta.supabaseAnonKey,
                  vapidPublicKey: meta.vapidPublicKey,
                  endpoint: newEndpoint,
                  rotationToken: body.rotationToken,
                });
              }
            }
          }
        }

        const clients = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });
        for (const client of clients) {
          client.postMessage({ type: 'LUNARA_PUSH_SUBSCRIPTION_CHANGED' });
        }
      } catch {
        // Fallback: next authenticated app launch reconciles subscription if background rotation failed
      }
    })()
  );
});
