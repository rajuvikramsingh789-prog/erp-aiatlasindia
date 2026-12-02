const configuredApiBase = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

function resolveDefaultApiBase(): string {
  if (configuredApiBase) {
    return configuredApiBase;
  }
  if (typeof window !== 'undefined') {
    const hostname = window.location.hostname.toLowerCase();
    if (hostname === 'erp.aiatlasindia.com' || hostname === 'www.erp.aiatlasindia.com') {
      return window.location.origin;
    }
  }
  return '';
}

export const API_BASE_URL = resolveDefaultApiBase();
export const APP_DOMAIN = (import.meta.env.VITE_APP_DOMAIN || 'erp.aiatlasindia.com')
  .trim()
  .replace(/^https?:\/\//i, '')
  .replace(/\/+$/, '');
export const PORTAL_URL = (import.meta.env.VITE_PORTAL_URL || 'https://aiatlasindia.com').trim().replace(/\/+$/, '');

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalizedPath}` : normalizedPath;
}
