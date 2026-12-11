// Pure Web Crypto implementation of RFC 8291 (aes128gcm) + RFC 8292 (VAPID ES256)
// Works natively in Supabase Edge Functions (Deno) and Node.js Web Crypto without external deps.

export interface WebPushSubscriptionKeys {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface VapidConfig {
  subject: string;
  publicKey: string;
  privateKey: string;
}

export interface PushNotificationPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  kind: 'morning_message' | 'daily_affirmation' | 'admin_message';
  dispatchId: string;
  senderName?: string;
}

export interface PushSendOutcome {
  status: 'accepted_by_push_service' | 'subscription_expired' | 'failed_retryable' | 'failed_permanent';
  httpStatus: number | null;
  errorCode: string | null;
  errorMessage: string | null;
}

const UTF8 = new TextEncoder();
const WEBPUSH_INFO_PREFIX = UTF8.encode('WebPush: info\0');
const CEK_INFO = UTF8.encode('Content-Encoding: aes128gcm\0');
const NONCE_INFO = UTF8.encode('Content-Encoding: nonce\0');

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.slice().buffer;
}

export function base64UrlToBytes(input: string): Uint8Array {
  const normalized = input.trim().replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

async function deriveHkdfBits(
  ikmBytes: Uint8Array,
  saltBytes: Uint8Array,
  infoBytes: Uint8Array,
  byteLength: number
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(ikmBytes),
    'HKDF',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: toArrayBuffer(saltBytes),
      info: toArrayBuffer(infoBytes),
    },
    key,
    byteLength * 8
  );
  return new Uint8Array(bits);
}

export async function buildVapidAuthorizationHeader(
  endpoint: string,
  vapid: VapidConfig
): Promise<string> {
  const parsed = new URL(endpoint);
  if (parsed.protocol !== 'https:') {
    throw new Error('Push endpoint must use HTTPS');
  }

  const publicBytes = base64UrlToBytes(vapid.publicKey);
  const privateBytes = base64UrlToBytes(vapid.privateKey);

  if (publicBytes.length !== 65 || publicBytes[0] !== 4) {
    throw new Error('Invalid VAPID public key: expected 65-byte uncompressed P-256 key');
  }
  if (privateBytes.length !== 32) {
    throw new Error('Invalid VAPID private key: expected 32-byte raw P-256 scalar');
  }

  const x = bytesToBase64Url(publicBytes.slice(1, 33));
  const y = bytesToBase64Url(publicBytes.slice(33, 65));
  const d = bytesToBase64Url(privateBytes);

  const signingKey = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x, y, d, ext: true },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  const headerSegment = bytesToBase64Url(UTF8.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const exp = Math.floor(Date.now() / 1000) + 12 * 60 * 60;
  const payloadSegment = bytesToBase64Url(
    UTF8.encode(
      JSON.stringify({
        aud: parsed.origin,
        exp,
        sub: vapid.subject,
      })
    )
  );

  const signingInput = `${headerSegment}.${payloadSegment}`;
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      signingKey,
      toArrayBuffer(UTF8.encode(signingInput))
    )
  );

  const jwt = `${signingInput}.${bytesToBase64Url(signature)}`;
  return `vapid t=${jwt}, k=${vapid.publicKey.trim()}`;
}

export async function encryptWebPushPayload(
  payloadJson: string,
  subscription: Pick<WebPushSubscriptionKeys, 'p256dh' | 'auth'>
): Promise<Uint8Array> {
  const uaPublicBytes = base64UrlToBytes(subscription.p256dh);
  const authSecretBytes = base64UrlToBytes(subscription.auth);

  if (uaPublicBytes.length !== 65 || uaPublicBytes[0] !== 4) {
    throw new Error('Invalid subscription p256dh public key');
  }
  if (authSecretBytes.length !== 16) {
    throw new Error('Invalid subscription auth secret');
  }

  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(uaPublicBytes),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const asKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );

  const asPublicBytes = new Uint8Array(
    await crypto.subtle.exportKey('raw', asKeyPair.publicKey)
  );
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'ECDH', public: uaPublicKey },
      asKeyPair.privateKey,
      256
    )
  );

  const keyInfo = concatBytes(WEBPUSH_INFO_PREFIX, uaPublicBytes, asPublicBytes);
  const ikm = await deriveHkdfBits(ecdhSecret, authSecretBytes, keyInfo, 32);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await deriveHkdfBits(ikm, salt, CEK_INFO, 16);
  const nonce = await deriveHkdfBits(ikm, salt, NONCE_INFO, 12);

  const plaintext = concatBytes(UTF8.encode(payloadJson), new Uint8Array([0x02]));
  const aesKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(cek),
    'AES-GCM',
    false,
    ['encrypt']
  );

  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(nonce), tagLength: 128 },
      aesKey,
      toArrayBuffer(plaintext)
    )
  );

  const recordSize = Math.max(4096, plaintext.length + 17);
  const header = new Uint8Array(16 + 4 + 1 + asPublicBytes.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, recordSize, false);
  header[20] = asPublicBytes.length;
  header.set(asPublicBytes, 21);

  return concatBytes(header, ciphertext);
}

export async function sendWebPush(
  subscription: WebPushSubscriptionKeys,
  payload: PushNotificationPayload,
  vapid: VapidConfig,
  options?: { topic?: string; ttlSeconds?: number; urgency?: 'very-low' | 'low' | 'normal' | 'high' }
): Promise<PushSendOutcome> {
  try {
    const authHeader = await buildVapidAuthorizationHeader(subscription.endpoint, vapid);
    const encryptedBody = await encryptWebPushPayload(JSON.stringify(payload), subscription);

    const headers: Record<string, string> = {
      Authorization: authHeader,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(options?.ttlSeconds ?? 43200),
      Urgency: options?.urgency ?? 'normal',
    };
    if (options?.topic) {
      headers['Topic'] = options.topic.slice(0, 32);
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 12_000);

    try {
      const response = await fetch(subscription.endpoint, {
        method: 'POST',
        headers,
        body: toArrayBuffer(encryptedBody),
        signal: controller.signal,
      });

      if (response.status >= 200 && response.status < 300) {
        return {
          status: 'accepted_by_push_service',
          httpStatus: response.status,
          errorCode: null,
          errorMessage: null,
        };
      }

      const rawErrorText = (await response.text().catch(() => '')).slice(0, 200).trim();

      if (response.status === 404 || response.status === 410) {
        return {
          status: 'subscription_expired',
          httpStatus: response.status,
          errorCode: `HTTP_${response.status}`,
          errorMessage: rawErrorText || 'Push subscription expired or unsubscribed',
        };
      }

      if (response.status === 429 || response.status >= 500) {
        return {
          status: 'failed_retryable',
          httpStatus: response.status,
          errorCode: `HTTP_${response.status}`,
          errorMessage: rawErrorText || `Push service temporary error (${response.status})`,
        };
      }

      return {
        status: 'failed_permanent',
        httpStatus: response.status,
        errorCode: `HTTP_${response.status}`,
        errorMessage: rawErrorText || `Push service rejected request (${response.status})`,
      };
    } finally {
      clearTimeout(timeoutId);
    }
  } catch (err) {
    const isAbort = err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
    return {
      status: 'failed_retryable',
      httpStatus: null,
      errorCode: isAbort ? 'TIMEOUT' : 'FETCH_ERROR',
      errorMessage: err instanceof Error ? err.message.slice(0, 200) : 'Push transport failure',
    };
  }
}
