import { apiUrl, describeApiTarget } from '../config/env';

const AUTH_TOKEN_STORAGE_KEY = 'erp_aiatlas_jwt';

export type ApiErrorKind =
  | 'network'
  | 'timeout'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'rate_limit'
  | 'database'
  | 'ai_provider'
  | 'invalid_response'
  | 'bad_request'
  | 'server';

export class ApiClientError extends Error {
  readonly kind: ApiErrorKind;
  readonly status?: number;
  readonly retryAfterSeconds?: number;
  readonly payload?: unknown;

  constructor(
    message: string,
    kind: ApiErrorKind,
    options?: { status?: number; retryAfterSeconds?: number; payload?: unknown }
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.kind = kind;
    this.status = options?.status;
    this.retryAfterSeconds = options?.retryAfterSeconds;
    this.payload = options?.payload;
  }
}

export function getStoredAuthToken(): string | null {
  try {
    return window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredAuthToken(token: string | null): void {
  try {
    if (token) {
      window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / SSR errors
  }
}

function classifyHttpError(
  status: number,
  path: string,
  targetLabel: string,
  payload: { error?: string; code?: string; retryAfterSeconds?: number } | null,
  retryAfterHeader: string | null
): ApiClientError {
  const serverMessage = typeof payload?.error === 'string' ? payload.error.trim() : '';
  const serverCode = typeof payload?.code === 'string' ? payload.code.trim().toUpperCase() : '';

  if (status === 401) {
    return new ApiClientError(
      serverMessage || 'Authentication required or session expired. Sign in via Auth / Admin and retry.',
      'unauthorized',
      { status }
    );
  }
  if (status === 403) {
    return new ApiClientError(
      serverMessage || `Access denied (HTTP 403) by CORS policy or role permissions at ${targetLabel}.`,
      'forbidden',
      { status }
    );
  }
  if (status === 404) {
    return new ApiClientError(
      serverMessage
        ? `API endpoint not found (${path}): ${serverMessage}`
        : `Backend endpoint ${path} returned HTTP 404 from ${targetLabel}. Confirm the Node.js ERP backend is deployed and routed for /api/.`,
      'not_found',
      { status }
    );
  }
  if (status === 429) {
    const retrySec =
      typeof payload?.retryAfterSeconds === 'number'
        ? payload.retryAfterSeconds
        : retryAfterHeader
        ? Number(retryAfterHeader)
        : undefined;
    const waitNote = retrySec && Number.isFinite(retrySec) ? ` Retry after ${retrySec}s.` : '';
    return new ApiClientError(
      (serverMessage || 'Rate limit or quota exceeded.') + waitNote,
      'rate_limit',
      { status, retryAfterSeconds: retrySec }
    );
  }
  if (status === 503 || serverCode === 'DATABASE_ERROR') {
    return new ApiClientError(
      serverMessage || 'Backend database is unavailable. Verify database connectivity on the backend server.',
      'database',
      { status, payload }
    );
  }
  if (status === 502 && (serverCode === 'AI_ENGINE_ERROR' || serverCode === 'AI_PROVIDER_ERROR')) {
    return new ApiClientError(
      serverMessage || 'AI query engine failed to process this request.',
      'ai_provider',
      { status }
    );
  }
  if (status >= 500) {
    return new ApiClientError(
      serverMessage || `ERP backend service error (HTTP ${status}) from ${targetLabel}. Check backend server logs.`,
      'server',
      { status }
    );
  }
  return new ApiClientError(serverMessage || `Request rejected with HTTP ${status}.`, 'bad_request', { status });
}

export async function fetchJson<T>(path: string, options?: RequestInit, timeoutMs = 15000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const token = getStoredAuthToken();
  const targetLabel = describeApiTarget();
  const requestUrl = apiUrl(path);

  try {
    const res = await fetch(requestUrl, {
      ...options,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options?.headers || {}),
      },
    });

    const rawText = await res.text();
    let parsed: (T & { error?: string; code?: string; retryAfterSeconds?: number }) | null = null;
    if (rawText.trim()) {
      try {
        parsed = JSON.parse(rawText) as T & { error?: string; code?: string; retryAfterSeconds?: number };
      } catch {
        parsed = null;
      }
    }

    if (!res.ok) {
      throw classifyHttpError(res.status, path, targetLabel, parsed, res.headers.get('Retry-After'));
    }

    if (parsed === null) {
      throw new ApiClientError(
        `Invalid non-JSON response received from ${targetLabel} (${path}). Ensure the ERP backend serves /api/* routes rather than HTML.`,
        'invalid_response',
        { status: res.status }
      );
    }

    return parsed;
  } catch (err) {
    if (err instanceof ApiClientError) {
      throw err;
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiClientError(
        `Request to ${targetLabel}${path} timed out after ${timeoutMs}ms. Verify the ERP backend server is online.`,
        'timeout'
      );
    }
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline) {
      throw new ApiClientError('Browser is offline. Reconnect to the internet and retry.', 'network');
    }
    const originHint = typeof window !== 'undefined' ? window.location.origin : 'this frontend';
    throw new ApiClientError(
      `Backend unavailable or blocked at ${targetLabel}${path}. Verify the Node.js ERP backend is running behind HTTPS and allows CORS from ${originHint}.`,
      'network'
    );
  } finally {
    clearTimeout(timer);
  }
}
