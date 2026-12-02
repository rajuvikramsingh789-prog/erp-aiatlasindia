import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import { fileURLToPath } from 'node:url';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = path.resolve(MODULE_DIR, '../..');
const MONOREPO_ROOT = path.resolve(BACKEND_ROOT, '..');

function loadEnvFileIfExists(filePath: string): void {
  if (!filePath || !fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf-8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

if (process.env.ENV_FILE?.trim()) {
  loadEnvFileIfExists(process.env.ENV_FILE.trim());
}
loadEnvFileIfExists('/etc/erp-aiatlasindia/backend.env');
loadEnvFileIfExists(path.join(BACKEND_ROOT, '.env'));
loadEnvFileIfExists(path.join(MONOREPO_ROOT, '.env'));

const VERCEL_PRODUCTION_ORIGIN = 'https://erp-aiatlasindia.vercel.app';
const VERCEL_PREVIEW_ORIGIN_REGEX = /^https:\/\/erp-aiatlasindia-[a-z0-9-]+-rajuvikramsingh789-7052\.vercel\.app$/i;

const PRODUCTION_ALLOWED_ORIGINS = [
  'https://erp.aiatlasindia.com',
  'https://www.erp.aiatlasindia.com',
  VERCEL_PRODUCTION_ORIGIN,
  'https://erp-aiatlasindia-3fncw0qf0-rajuvikramsingh789-7052.vercel.app',
];

const DEV_ALLOWED_ORIGINS = [
  ...PRODUCTION_ALLOWED_ORIGINS,
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:3001',
  'http://127.0.0.1:3001',
];

const PLACEHOLDER_SECRET_FRAGMENTS = [
  'changeme',
  'replace-me',
  'replace_with',
  'your-secret',
  'example-secret',
  'default-secret',
  '00000000',
];

export interface BackendConfig {
  nodeEnv: string;
  port: number;
  host: string;
  trustProxy: boolean;
  publicDomain: string;
  apiBaseUrl: string;
  allowedOrigins: string[];
  databaseUrl: string;
  databasePath: string;
  frontendDistDir: string;
  tallySyncSecret: string;
  authJwtSecret: string;
  authRequired: boolean;
  rateLimitWindowMs: number;
  rateLimitMaxRequests: number;
  rateLimitAuthMax: number;
}

const EPHEMERAL_DEV_JWT_SECRET = crypto.randomBytes(32).toString('hex');

export function assertStrongProductionSecret(secret: string, envName: string, minLength: number): void {
  if (!secret || secret.length < minLength) {
    throw new Error(`${envName} (>= ${minLength} chars) must be set when NODE_ENV=production`);
  }
  const lower = secret.toLowerCase();
  if (PLACEHOLDER_SECRET_FRAGMENTS.some((frag) => lower.includes(frag))) {
    throw new Error(`${envName} must not use a placeholder or default value in production`);
  }
  if (new Set(secret).size < 8) {
    throw new Error(`${envName} lacks sufficient character diversity for production use`);
  }
}

export function getBackendConfig(): BackendConfig {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const configuredOrigins = (process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  const allowedOrigins =
    configuredOrigins.length > 0
      ? configuredOrigins
      : nodeEnv === 'production'
      ? PRODUCTION_ALLOWED_ORIGINS
      : DEV_ALLOWED_ORIGINS;

  const databaseUrl = (process.env.DATABASE_URL || '').trim();
  const rawDbPath = process.env.DATABASE_PATH?.trim();
  const databasePath = rawDbPath
    ? rawDbPath === ':memory:'
      ? ':memory:'
      : path.isAbsolute(rawDbPath)
      ? rawDbPath
      : path.resolve(BACKEND_ROOT, rawDbPath)
    : path.join(MONOREPO_ROOT, 'database', 'data', 'erp_atlas.db');

  const rawDistDir = process.env.FRONTEND_DIST_DIR?.trim();
  const frontendDistDir = rawDistDir
    ? path.isAbsolute(rawDistDir)
      ? rawDistDir
      : path.resolve(BACKEND_ROOT, rawDistDir)
    : path.join(MONOREPO_ROOT, 'frontend', 'dist');

  const port = Number(process.env.PORT || 3001);
  const configuredJwtSecret = (process.env.AUTH_JWT_SECRET || '').trim();
  const configuredTallySecret = (
    process.env.TALLY_SYNC_TOKEN ||
    process.env.TALLY_SYNC_SECRET ||
    ''
  ).trim();

  if (nodeEnv === 'production') {
    assertStrongProductionSecret(configuredJwtSecret, 'AUTH_JWT_SECRET', 32);
    assertStrongProductionSecret(configuredTallySecret, 'TALLY_SYNC_SECRET', 24);
  }

  const publicDomain = (process.env.PUBLIC_DOMAIN || 'https://erp.aiatlasindia.com').replace(/\/+$/, '');
  const defaultApiBase = nodeEnv === 'production' ? publicDomain : `http://localhost:${port}`;

  return {
    nodeEnv,
    port,
    host: process.env.HOST || (nodeEnv === 'production' ? '127.0.0.1' : '0.0.0.0'),
    trustProxy: process.env.TRUST_PROXY === 'true' || nodeEnv === 'production',
    publicDomain,
    apiBaseUrl: (process.env.API_BASE_URL || defaultApiBase).replace(/\/+$/, ''),
    allowedOrigins,
    databaseUrl,
    databasePath,
    frontendDistDir,
    tallySyncSecret: configuredTallySecret,
    authJwtSecret: configuredJwtSecret || EPHEMERAL_DEV_JWT_SECRET,
    authRequired: nodeEnv === 'production' ? process.env.AUTH_REQUIRED !== 'false' : process.env.AUTH_REQUIRED === 'true',
    rateLimitWindowMs: Math.max(1000, Number(process.env.RATE_LIMIT_WINDOW_MS || 60_000)),
    rateLimitMaxRequests: Math.max(10, Number(process.env.RATE_LIMIT_MAX || 120)),
    rateLimitAuthMax: Math.max(5, Number(process.env.RATE_LIMIT_AUTH_MAX || 20)),
  };
}

/**
 * Validates Tally Sync Bridge token authentication using constant-time comparison.
 * Fails closed when no token is configured in production.
 */
export function isBridgeAuthorized(
  req: http.IncomingMessage,
  expectedToken: string,
  nodeEnv = process.env.NODE_ENV || 'development'
): boolean {
  if (!expectedToken) {
    return nodeEnv !== 'production';
  }
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  const secretHeader =
    typeof req.headers['x-tally-sync-secret'] === 'string'
      ? req.headers['x-tally-sync-secret'].trim()
      : typeof req.headers['x-tally-sync-token'] === 'string'
      ? req.headers['x-tally-sync-token'].trim()
      : '';

  const provided = secretHeader || bearerToken;
  if (!provided) return false;

  const expectedBuf = Buffer.from(expectedToken, 'utf-8');
  const providedBuf = Buffer.from(provided, 'utf-8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Checks if a request Origin header is permitted by the strict CORS allowlist.
 * Also allows this project's scoped Vercel preview URLs when Vercel production origin is enabled.
 */
export function isOriginAllowed(origin: string | undefined, allowedOrigins: string[]): boolean {
  if (!origin) return true;
  const normalized = origin.trim().replace(/\/+$/, '');
  if (allowedOrigins.includes(normalized)) {
    return true;
  }
  if (allowedOrigins.includes(VERCEL_PRODUCTION_ORIGIN) && VERCEL_PREVIEW_ORIGIN_REGEX.test(normalized)) {
    return true;
  }
  return false;
}

/**
 * Builds strict CORS response headers for an allowed origin.
 */
export function buildCorsHeaders(origin: string | undefined, allowedOrigins: string[]): Record<string, string> {
  if (!origin || !isOriginAllowed(origin, allowedOrigins)) {
    return {};
  }
  return {
    'Access-Control-Allow-Origin': origin.trim().replace(/\/+$/, ''),
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Tally-Sync-Secret, X-Tally-Sync-Token, X-Request-Id',
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}
