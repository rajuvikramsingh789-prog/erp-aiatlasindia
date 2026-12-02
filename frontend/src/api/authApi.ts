import type { AuthSessionResponse, AuthStatusResponse } from '../types/erp';
import { fetchJson, setStoredAuthToken } from './client';

export async function fetchAuthStatus(): Promise<AuthStatusResponse> {
  return fetchJson<AuthStatusResponse>('/api/auth/status', undefined, 3000);
}

export async function bootstrapAdminUser(payload: {
  fullName: string;
  email: string;
  password: string;
  companyName?: string;
  gstin?: string;
  stateName?: string;
}): Promise<AuthSessionResponse> {
  const result = await fetchJson<AuthSessionResponse>('/api/auth/bootstrap', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  setStoredAuthToken(result.token);
  return result;
}

export async function loginUserSession(payload: {
  email: string;
  password: string;
}): Promise<AuthSessionResponse> {
  const result = await fetchJson<AuthSessionResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  setStoredAuthToken(result.token);
  return result;
}

export async function logoutUserSession(): Promise<void> {
  try {
    await fetchJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  } finally {
    setStoredAuthToken(null);
  }
}
