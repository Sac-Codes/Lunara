export type AuthFailureCategory =
  | 'http_auth_error'
  | 'http_server_error'
  | 'network_failure'
  | 'dns_or_tls_error'
  | 'timeout'
  | 'cors_error'
  | 'configuration_error'
  | 'unknown_error';

export type AuthErrorSource =
  | 'supabase-auth-error'
  | 'network-fetch-error'
  | 'supabase-data-error'
  | 'unknown-error';

export type AuthFlowStage =
  | 'signInWithPassword'
  | 'getSessionUserWithRole'
  | 'signUp'
  | 'resetPassword';

export type PWADisplayMode =
  | 'standalone'
  | 'minimal-ui'
  | 'fullscreen'
  | 'window-controls-overlay'
  | 'browser'
  | 'unknown';

export interface ObservedFetchFailure {
  timestamp: number;
  requestHostname: string | null;
  httpStatus: number | null;
  errorName: string | null;
  errorMessage: string | null;
  errorStack: string | null;
  causeName: string | null;
  causeCode: string | null;
  causeMessage: string | null;
}

export interface AuthFailureDiagnostic {
  timestamp: string;
  stage: AuthFlowStage;
  category: AuthFailureCategory;
  categoryLabel: string;
  categoryNote: string;
  source: AuthErrorSource;
  isSupabaseAuthError: boolean;
  supabaseErrorName: string | null;
  supabaseErrorCode: string | null;
  errorName: string;
  errorMessage: string;
  errorStack: string | null;
  requestHostname: string | null;
  httpStatus: number | null;
  userAgent: string;
  isInstalledPWA: boolean | null;
  pwaDisplayMode: PWADisplayMode;
  navigatorOnline: boolean | null;
  serviceWorkerControlled: boolean | null;
}

const MAX_OBSERVED_AGE_MS = 30_000;
const MAX_STACK_LENGTH = 1500;
const MAX_STACK_LINES = 12;

let lastObservedFetchFailure: ObservedFetchFailure | null = null;

/**
 * Extracts only the hostname from a URL or Request object.
 * Never returns protocol credentials, paths, query strings, or hash fragments.
 */
export function extractSafeHostname(input: RequestInfo | URL | string | null | undefined): string | null {
  if (!input) return null;

  try {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : typeof Request !== 'undefined' && input instanceof Request
            ? input.url
            : '';

    if (!rawUrl) return null;

    const base =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'https://invalid.local';
    const parsed = new URL(rawUrl, base);
    return parsed.hostname || null;
  } catch {
    return null;
  }
}

export function getConfiguredSupabaseHostname(): string | null {
  const raw = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
  return extractSafeHostname(raw);
}

/**
 * Redacts URL paths/query/hash parameters, bearer tokens, JWTs, API keys, and
 * credential-like patterns from diagnostic error text or stack traces.
 */
export function sanitizeDiagnosticText(text: string | null | undefined): string {
  if (!text) return '';

  return text
    .replace(/(https?:\/\/[^/\s:?#]+)(?::\d+)?[^\s)"']*/gi, '$1/[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[JWT_REDACTED]')
    .replace(/\bsb_(?:publishable|secret)_[A-Za-z0-9_-]+/gi, '[KEY_REDACTED]')
    .replace(/([?&](?:token|access_token|refresh_token|apikey|code|password)=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/(password\s*[:=]\s*)([^\s,;]+)/gi, '$1[REDACTED]');
}

function sanitizeStackTrace(stack: unknown): string | null {
  if (typeof stack !== 'string' || !stack.trim()) return null;

  const trimmedLines = stack
    .split('\n')
    .slice(0, MAX_STACK_LINES)
    .map((line) => sanitizeDiagnosticText(line.trimEnd()))
    .join('\n');

  if (trimmedLines.length <= MAX_STACK_LENGTH) {
    return trimmedLines;
  }

  return `${trimmedLines.slice(0, MAX_STACK_LENGTH)}... [truncated]`;
}

function extractCauseDetails(err: unknown): {
  causeName: string | null;
  causeCode: string | null;
  causeMessage: string | null;
} {
  if (!err || typeof err !== 'object' || !('cause' in err)) {
    return { causeName: null, causeCode: null, causeMessage: null };
  }

  const cause = (err as { cause?: unknown }).cause;
  if (!cause || typeof cause !== 'object') {
    return { causeName: null, causeCode: null, causeMessage: null };
  }

  const c = cause as { name?: unknown; code?: unknown; message?: unknown };
  return {
    causeName: typeof c.name === 'string' ? c.name : null,
    causeCode: typeof c.code === 'string' ? c.code : null,
    causeMessage: typeof c.message === 'string' ? sanitizeDiagnosticText(c.message) : null,
  };
}

export function clearLastObservedFetchFailure(): void {
  lastObservedFetchFailure = null;
}

export function consumeRecentObservedFetchFailure(): ObservedFetchFailure | null {
  if (!lastObservedFetchFailure) return null;
  const age = Date.now() - lastObservedFetchFailure.timestamp;
  const captured = lastObservedFetchFailure;
  lastObservedFetchFailure = null;
  if (age > MAX_OBSERVED_AGE_MS) {
    return null;
  }
  return captured;
}

/**
 * Passive fetch observer for the Supabase client.
 * Passes all requests and errors through unchanged while recording non-sensitive
 * transport/HTTP status metadata when a request fails.
 */
export function createDiagnosticSupabaseFetch(baseFetch?: typeof fetch): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const requestHostname = extractSafeHostname(input);
    const fetchImpl = baseFetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));

    try {
      const response = await fetchImpl(input, init);
      if (!response.ok) {
        lastObservedFetchFailure = {
          timestamp: Date.now(),
          requestHostname,
          httpStatus: response.status,
          errorName: null,
          errorMessage: null,
          errorStack: null,
          causeName: null,
          causeCode: null,
          causeMessage: null,
        };
      }
      return response;
    } catch (err) {
      const errorObj = err instanceof Error ? err : null;
      const causeDetails = extractCauseDetails(err);
      lastObservedFetchFailure = {
        timestamp: Date.now(),
        requestHostname,
        httpStatus: null,
        errorName: errorObj?.name || (err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : 'Error'),
        errorMessage: sanitizeDiagnosticText(
          errorObj?.message || (typeof err === 'string' ? err : 'Fetch threw a non-Error value')
        ),
        errorStack: sanitizeStackTrace(errorObj?.stack),
        ...causeDetails,
      };
      throw err;
    }
  };
}

export function detectPWADisplayContext(): {
  isInstalledPWA: boolean | null;
  pwaDisplayMode: PWADisplayMode;
} {
  if (typeof window === 'undefined') {
    return { isInstalledPWA: null, pwaDisplayMode: 'unknown' };
  }

  try {
    const iosStandalone =
      (window.navigator as unknown as { standalone?: boolean } | undefined)?.standalone === true;
    const androidTwaReferrer =
      typeof document !== 'undefined' && document.referrer.startsWith('android-app://');

    if (typeof window.matchMedia === 'function') {
      const modes: Array<Exclude<PWADisplayMode, 'browser' | 'unknown'>> = [
        'standalone',
        'minimal-ui',
        'fullscreen',
        'window-controls-overlay',
      ];
      for (const mode of modes) {
        if (window.matchMedia(`(display-mode: ${mode})`).matches) {
          return { isInstalledPWA: true, pwaDisplayMode: mode };
        }
      }

      if (iosStandalone || androidTwaReferrer) {
        return { isInstalledPWA: true, pwaDisplayMode: 'standalone' };
      }

      if (window.matchMedia('(display-mode: browser)').matches) {
        return { isInstalledPWA: false, pwaDisplayMode: 'browser' };
      }
    }

    if (iosStandalone || androidTwaReferrer) {
      return { isInstalledPWA: true, pwaDisplayMode: 'standalone' };
    }

    return { isInstalledPWA: null, pwaDisplayMode: 'unknown' };
  } catch {
    return { isInstalledPWA: null, pwaDisplayMode: 'unknown' };
  }
}

function getSafeUserAgent(): string {
  if (typeof navigator === 'undefined' || typeof navigator.userAgent !== 'string') {
    return 'unavailable';
  }
  return navigator.userAgent;
}

function getNavigatorOnline(): boolean | null {
  if (typeof navigator === 'undefined' || typeof navigator.onLine !== 'boolean') {
    return null;
  }
  return navigator.onLine;
}

function getServiceWorkerControlled(): boolean | null {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  return Boolean(navigator.serviceWorker.controller);
}

interface BuildDiagnosticOptions {
  stage: AuthFlowStage;
  error?: unknown;
  observedFetch?: ObservedFetchFailure | null;
  fallbackStatus?: number | null;
  fallbackCode?: string | null;
}

const DNS_OR_TLS_PATTERN =
  /(\bENOTFOUND\b|\bEAI_AGAIN\b|\bERR_NAME_NOT_RESOLVED\b|\bERR_CERT_[A-Z0-9_]+\b|\bERR_SSL_[A-Z0-9_]+\b|\bDEPTH_ZERO_SELF_SIGNED_CERT\b|\bUNABLE_TO_VERIFY_LEAF_SIGNATURE\b|\bCERT_[A-Z0-9_]+\b|certificate|tls handshake|ssl error|\bdns\b)/i;

const CORS_PATTERN = /(access-control-allow-origin|cross-origin|\bcors\b)/i;

const TIMEOUT_PATTERN = /\b(timed?\s*out|timeout|etimedout)\b/i;

const GENERIC_NETWORK_PATTERN =
  /(failed to fetch|load failed|networkerror|network request failed|fetch failed|err_network|err_internet_disconnected)/i;

export function buildAuthFailureDiagnostic(options: BuildDiagnosticOptions): AuthFailureDiagnostic {
  const { stage, error, observedFetch, fallbackStatus, fallbackCode } = options;

  const errObj = error && typeof error === 'object' ? (error as Record<string, unknown>) : null;
  const isSupabaseAuthObj = Boolean(
    errObj &&
      ('__isAuthError' in errObj ||
        (typeof errObj.name === 'string' && errObj.name.startsWith('Auth')))
  );

  const supabaseErrorName = isSupabaseAuthObj && typeof errObj?.name === 'string' ? errObj.name : null;
  const supabaseErrorCode =
    typeof errObj?.code === 'string'
      ? errObj.code
      : typeof fallbackCode === 'string'
        ? fallbackCode
        : null;

  const rawSupabaseStatus =
    typeof errObj?.status === 'number' && errObj.status > 0 ? errObj.status : null;
  const rawObservedStatus =
    observedFetch?.httpStatus && observedFetch.httpStatus > 0 ? observedFetch.httpStatus : null;
  const rawFallbackStatus =
    typeof fallbackStatus === 'number' && fallbackStatus > 0 ? fallbackStatus : null;
  const httpStatus = rawSupabaseStatus ?? rawObservedStatus ?? rawFallbackStatus ?? null;

  const preferObservedRawFetchError = Boolean(
    observedFetch?.errorName &&
      (!isSupabaseAuthObj ||
        supabaseErrorName === 'AuthRetryableFetchError' ||
        httpStatus === null)
  );

  const rawErrorName = preferObservedRawFetchError
    ? observedFetch!.errorName!
    : typeof errObj?.name === 'string'
      ? errObj.name
      : 'Error';

  const rawMessageInput = preferObservedRawFetchError
    ? observedFetch?.errorMessage || ''
    : typeof errObj?.message === 'string'
      ? errObj.message
      : typeof error === 'string'
        ? error
        : 'Unknown authentication error';

  const errorMessage = sanitizeDiagnosticText(rawMessageInput) || 'Unknown authentication error';

  const errorStack = preferObservedRawFetchError
    ? observedFetch?.errorStack ?? sanitizeStackTrace(errObj?.stack)
    : sanitizeStackTrace(errObj?.stack);

  const combinedInspectionText = [
    rawErrorName,
    errorMessage,
    observedFetch?.causeName,
    observedFetch?.causeCode,
    observedFetch?.causeMessage,
  ]
    .filter(Boolean)
    .join(' ');

  let category: AuthFailureCategory = 'unknown_error';
  let categoryLabel = 'Unexpected error';
  let categoryNote = 'The authentication call failed without an identifiable HTTP or network category.';
  let source: AuthErrorSource = isSupabaseAuthObj ? 'supabase-auth-error' : 'unknown-error';
  let isSupabaseAuthError = isSupabaseAuthObj;

  if (
    httpStatus === 408 ||
    httpStatus === 504 ||
    rawErrorName === 'TimeoutError' ||
    TIMEOUT_PATTERN.test(combinedInspectionText)
  ) {
    category = 'timeout';
    categoryLabel = 'Request timeout';
    categoryNote =
      httpStatus !== null
        ? `The request timed out with HTTP ${httpStatus}.`
        : 'The request timed out before receiving a server response.';
    source = httpStatus !== null && isSupabaseAuthObj ? 'supabase-auth-error' : 'network-fetch-error';
    isSupabaseAuthError = httpStatus !== null && isSupabaseAuthObj;
  } else if (rawErrorName === 'AbortError') {
    category = 'timeout';
    categoryLabel = 'Request aborted or timed out';
    categoryNote =
      'The browser aborted the fetch request (AbortError), which may indicate a timeout or interrupted navigation.';
    source = 'network-fetch-error';
    isSupabaseAuthError = false;
  } else if (httpStatus !== null && httpStatus >= 400 && httpStatus < 500) {
    category = 'http_auth_error';
    categoryLabel = 'HTTP authentication error';
    categoryNote = `Authentication server responded with HTTP ${httpStatus}${
      supabaseErrorCode ? ` (${supabaseErrorCode})` : ''
    }.`;
    source = isSupabaseAuthObj ? 'supabase-auth-error' : 'supabase-data-error';
    isSupabaseAuthError = isSupabaseAuthObj;
  } else if (httpStatus !== null && httpStatus >= 500) {
    category = 'http_server_error';
    categoryLabel = 'HTTP server / gateway error';
    categoryNote = `Upstream server or gateway responded with HTTP ${httpStatus}.`;
    source = isSupabaseAuthObj ? 'supabase-auth-error' : 'supabase-data-error';
    isSupabaseAuthError = isSupabaseAuthObj;
  } else if (DNS_OR_TLS_PATTERN.test(combinedInspectionText)) {
    category = 'dns_or_tls_error';
    categoryLabel = 'DNS or TLS failure';
    categoryNote = 'Explicit DNS resolution or TLS/certificate failure detail was reported by the runtime.';
    source = 'network-fetch-error';
    isSupabaseAuthError = false;
  } else if (CORS_PATTERN.test(combinedInspectionText)) {
    category = 'cors_error';
    categoryLabel = 'Browser CORS error';
    categoryNote = 'Explicit cross-origin (CORS) restriction detail was reported by the runtime.';
    source = 'network-fetch-error';
    isSupabaseAuthError = false;
  } else if (
    httpStatus === null &&
    (rawErrorName === 'TypeError' ||
      supabaseErrorName === 'AuthRetryableFetchError' ||
      GENERIC_NETWORK_PATTERN.test(combinedInspectionText))
  ) {
    category = 'network_failure';
    categoryLabel = 'Network failure (generic fetch error)';
    categoryNote =
      'The browser returned a generic fetch TypeError with no HTTP status code. Browsers intentionally hide transport details in TypeError ("Failed to fetch"), so offline state, DNS resolution failure, TLS/certificate issues, CORS/proxy/ad-blocker blocks, or dropped connections cannot be distinguished from JS alone.';
    source = 'network-fetch-error';
    isSupabaseAuthError = false;
  } else if (isSupabaseAuthObj) {
    category = supabaseErrorName === 'AuthUnknownError' ? 'unknown_error' : 'http_auth_error';
    categoryLabel = 'Supabase Auth error';
    categoryNote = `Supabase Auth returned ${supabaseErrorName || 'AuthError'}.`;
    source = 'supabase-auth-error';
    isSupabaseAuthError = true;
  } else if (supabaseErrorCode) {
    category = 'unknown_error';
    categoryLabel = 'Backend data error';
    categoryNote = `Supabase query returned error code ${supabaseErrorCode}.`;
    source = 'supabase-data-error';
    isSupabaseAuthError = false;
  }

  const pwa = detectPWADisplayContext();
  const requestHostname = observedFetch?.requestHostname || getConfiguredSupabaseHostname();

  return {
    timestamp: new Date().toISOString(),
    stage,
    category,
    categoryLabel,
    categoryNote,
    source,
    isSupabaseAuthError,
    supabaseErrorName,
    supabaseErrorCode,
    errorName: rawErrorName,
    errorMessage,
    errorStack,
    requestHostname,
    httpStatus,
    userAgent: getSafeUserAgent(),
    isInstalledPWA: pwa.isInstalledPWA,
    pwaDisplayMode: pwa.pwaDisplayMode,
    navigatorOnline: getNavigatorOnline(),
    serviceWorkerControlled: getServiceWorkerControlled(),
  };
}

export function getHelpfulAuthErrorMessage(
  diagnostic: AuthFailureDiagnostic,
  fallbackMessage: string
): string {
  switch (diagnostic.category) {
    case 'network_failure':
      return diagnostic.navigatorOnline === false
        ? 'You appear to be offline. Reconnect to the internet and try again.'
        : "Unable to reach Lunara's sign-in service. Check your internet connection, VPN, Private DNS, or content blocker and try again.";
    case 'dns_or_tls_error':
      return "Could not establish a secure connection to Lunara's sign-in service. Check your device date/time, network, or Private DNS settings and try again.";
    case 'timeout':
      return 'The sign-in request timed out. Please check your connection and try again.';
    case 'cors_error':
      return 'The browser blocked the sign-in request due to a cross-origin restriction. Please refresh and try again.';
    case 'http_server_error':
      return 'The authentication service is temporarily unavailable. Please wait a moment and try again.';
    case 'configuration_error':
      return 'Authentication is not configured in this environment.';
    case 'http_auth_error':
    case 'unknown_error':
    default:
      return fallbackMessage;
  }
}

export function logAuthDiagnostic(diagnostic: AuthFailureDiagnostic): void {
  // Diagnostics remain strictly local to the browser console and UI; no secrets, tokens, headers, or credentials are logged.
  console.error('[Lunara Auth Diagnostics]', diagnostic);
}

export function formatAuthDiagnosticForDisplay(diagnostic: AuthFailureDiagnostic): string {
  return JSON.stringify(diagnostic, null, 2);
}
