const PRODUCTION_BACKEND_ORIGIN = 'https://erp.aiatlasindia.com';
const configuredApiBase = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

function resolveDefaultApiBase(): string {
  if (typeof window !== 'undefined') {
    const hostname = window.location.hostname.toLowerCase();
    // Always route same-origin (/api/* -> local backend or Vite proxy) when opened on localhost/127.0.0.1
    if (hostname === 'localhost' || hostname === '127.0.0.1') {
      return '';
    }
    if (configuredApiBase) {
      return configuredApiBase;
    }
    if (hostname === 'erp.aiatlasindia.com' || hostname === 'www.erp.aiatlasindia.com') {
      return window.location.origin;
    }
    if (hostname === 'erp-aiatlasindia.vercel.app' || hostname.endsWith('.vercel.app')) {
      return PRODUCTION_BACKEND_ORIGIN;
    }
    if (import.meta.env.PROD) {
      return PRODUCTION_BACKEND_ORIGIN;
    }
  }
  return configuredApiBase;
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

export function isLocalBrowserHost(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  const hostname = window.location.hostname.toLowerCase();
  return hostname === 'localhost' || hostname === '127.0.0.1';
}

export function describeApiTarget(): string {
  if (API_BASE_URL) {
    return API_BASE_URL;
  }
  if (typeof window !== 'undefined') {
    return window.location.origin;
  }
  return PRODUCTION_BACKEND_ORIGIN;
}
