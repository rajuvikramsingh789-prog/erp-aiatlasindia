import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { getActiveCompany, type RoleName } from '../../../database/src/index.ts';
import { TallyConnectorClient } from '../../../tally-connector/src/index.ts';
import { buildCorsHeaders, type BackendConfig } from '../config/env.ts';
import type { AuthTokenClaims } from '../security/auth.ts';
import { logger } from '../security/logger.ts';
import { RateLimiter } from '../security/rateLimiter.ts';
import { PayloadTooLargeError, ValidationError } from '../security/validation.ts';

export const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024; // 2 MB
export const defaultRateLimiter = new RateLimiter();

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

export interface RequestMeta {
  requestId: string;
  startedAt: number;
  method: string;
  pathname: string;
  ip: string;
  user?: AuthTokenClaims | null;
  extraHeaders: Record<string, string>;
}

export const requestMetaMap = new WeakMap<http.IncomingMessage, RequestMeta>();

export interface ApiRequestContext {
  db: DatabaseSync;
  config: BackendConfig;
  tallyClient: TallyConnectorClient;
  rateLimiter?: RateLimiter;
}

export interface RouteContext {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  method: string;
  pathname: string;
  db: DatabaseSync;
  config: BackendConfig;
  tallyClient: TallyConnectorClient;
  requestId: string;
  ip: string;
  authUser: AuthTokenClaims | null;
  usersExist: boolean;
  authEnforced: boolean;
}

export function getClientIp(req: http.IncomingMessage, trustProxy = false): string {
  const remoteAddr = req.socket?.remoteAddress || '127.0.0.1';
  const isTrustedHop =
    trustProxy &&
    (remoteAddr === '127.0.0.1' ||
      remoteAddr === '::1' ||
      remoteAddr === '::ffff:127.0.0.1' ||
      remoteAddr.startsWith('10.') ||
      remoteAddr.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(remoteAddr));

  if (isTrustedHop) {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      return forwarded.split(',')[0].trim();
    }
    const realIp = req.headers['x-real-ip'];
    if (typeof realIp === 'string' && realIp.trim()) {
      return realIp.trim();
    }
  }
  return remoteAddr;
}

export function isBridgeRoutePath(pathname: string): boolean {
  return (
    pathname === '/api/tally/sync/pull' ||
    pathname === '/api/tally/sync/pending' ||
    pathname === '/api/tally/sync/ack' ||
    pathname === '/api/tally/sync'
  );
}

export function getRequiredRolesForRoute(method: string, pathname: string): RoleName[] | null {
  if (
    (method === 'GET' && (pathname === '/api/health' || pathname === '/api/auth/status')) ||
    (method === 'POST' &&
      (pathname === '/api/auth/bootstrap' ||
        pathname === '/api/auth/login' ||
        pathname === '/api/auth/logout' ||
        pathname === '/api/audits' ||
        pathname === '/api/roi/assessments' ||
        pathname === '/api/tally/sync/pull' ||
        pathname === '/api/tally/sync/ack' ||
        pathname === '/api/tally/sync')) ||
    (method === 'GET' && pathname === '/api/tally/sync/pending')
  ) {
    return null;
  }

  if (method === 'GET' && pathname === '/api/auth/me') {
    return ['Admin', 'Accountant', 'Inventory Manager'];
  }

  if (pathname === '/api/users' || pathname === '/api/roles') {
    return ['Admin'];
  }

  if (
    pathname === '/api/company' ||
    pathname === '/api/companies' ||
    /^\/api\/companies\/\d+(\/activate)?$/.test(pathname) ||
    pathname === '/api/ingest' ||
    /^\/api\/tally\/sync\/retry\/\d+$/.test(pathname)
  ) {
    return method === 'GET' ? ['Admin', 'Accountant', 'Inventory Manager'] : ['Admin'];
  }

  if (pathname === '/api/ledgers' || /^\/api\/ledgers\/\d+$/.test(pathname)) {
    return method === 'GET' ? ['Admin', 'Accountant', 'Inventory Manager'] : ['Admin', 'Accountant'];
  }

  if (
    pathname === '/api/godowns' ||
    /^\/api\/godowns\/\d+$/.test(pathname) ||
    pathname === '/api/stock-movements' ||
    pathname === '/api/inventory/items' ||
    /^\/api\/inventory\/items\/\d+$/.test(pathname) ||
    pathname === '/api/inventory/skus'
  ) {
    return method === 'GET' ? ['Admin', 'Accountant', 'Inventory Manager'] : ['Admin', 'Inventory Manager'];
  }

  if (pathname === '/api/vouchers') {
    return ['Admin', 'Accountant', 'Inventory Manager'];
  }

  if (
    pathname === '/api/invoices/extract' ||
    pathname === '/api/ai/draft-voucher' ||
    pathname === '/api/ai/confirm-voucher'
  ) {
    return ['Admin', 'Accountant'];
  }

  if (method === 'GET' && (pathname === '/api/audits' || pathname === '/api/roi/assessments')) {
    return ['Admin', 'Accountant'];
  }

  return ['Admin', 'Accountant', 'Inventory Manager'];
}

export function sendJson(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  status: number,
  payload: unknown,
  config: BackendConfig,
  extraHeaders?: Record<string, string>
): void {
  const corsHeaders = buildCorsHeaders(req.headers.origin, config.allowedOrigins);
  const meta = requestMetaMap.get(req);
  if (meta && meta.pathname.startsWith('/api/')) {
    const durationMs = Date.now() - meta.startedAt;
    const logFields = {
      requestId: meta.requestId,
      method: meta.method,
      path: meta.pathname,
      status,
      durationMs,
      ip: meta.ip,
      userId: meta.user?.sub ?? null,
      role: meta.user?.role ?? null,
    };
    if (status >= 500) {
      logger.error('api_response', logFields);
    } else if (status >= 400) {
      logger.warn('api_response', logFields);
    } else if (meta.pathname !== '/api/health') {
      logger.info('api_response', logFields);
    }
  }

  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    ...(meta?.extraHeaders ?? {}),
    ...corsHeaders,
    ...(extraHeaders ?? {}),
  });
  res.end(JSON.stringify(payload));
}

export async function readJsonBody<T>(req: http.IncomingMessage, maxBytes = MAX_JSON_BODY_BYTES): Promise<T> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) return {} as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new ValidationError('Invalid JSON payload in request body');
  }
}

export function serveStaticFile(reqPath: string, res: http.ServerResponse, distDir: string): boolean {
  if (!fs.existsSync(distDir)) return false;

  const resolvedDist = path.resolve(distDir);
  let decodedPath = reqPath;
  try {
    decodedPath = decodeURIComponent(reqPath);
  } catch {
    res.writeHead(400);
    res.end('Bad Request');
    return true;
  }

  const cleanPath = decodedPath === '/' ? '/index.html' : decodedPath;
  const candidate = path.resolve(resolvedDist, cleanPath.replace(/^\/+/, ''));
  if (candidate !== resolvedDist && !candidate.startsWith(resolvedDist + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return true;
  }

  let filePath = candidate;
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(resolvedDist, 'index.html');
  }
  if (!fs.existsSync(filePath)) return false;

  const ext = path.extname(filePath).toLowerCase();
  const isImmutableAsset = cleanPath.startsWith('/assets/');
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Cache-Control': isImmutableAsset
      ? 'public, max-age=2592000, immutable'
      : ext === '.html'
      ? 'no-cache, no-store, must-revalidate'
      : 'public, max-age=3600',
  });
  fs.createReadStream(filePath).pipe(res);
  return true;
}

export function ensureActiveCompanyOrError(
  db: DatabaseSync,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  config: BackendConfig
) {
  const company = getActiveCompany(db);
  if (!company) {
    sendJson(
      req,
      res,
      400,
      { error: 'No active company configured. Create a company via POST /api/company or import data first.' },
      config
    );
    return null;
  }
  return company;
}
