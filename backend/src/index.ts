import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase, type DbClient } from '../../database/src/index.ts';
import { TallyConnectorClient } from '../../tally-connector/src/index.ts';
import {
  buildCorsHeaders,
  getBackendConfig,
  isOriginAllowed,
  type BackendConfig,
} from './config/env.ts';
import {
  defaultRateLimiter,
  getClientIp,
  getRequiredRolesForRoute,
  isBridgeRoutePath,
  requestMetaMap,
  sendJson,
  serveStaticFile,
  type ApiRequestContext,
  type RouteContext,
} from './http/context.ts';
import { handleAiAndTelemetryRoutes } from './routes/aiAndTelemetryRoutes.ts';
import { handleAuthRoutes } from './routes/authRoutes.ts';
import { handleMastersRoutes } from './routes/mastersRoutes.ts';
import { handleTallySyncRoutes } from './routes/tallySyncRoutes.ts';
import { handleVouchersAndReportsRoutes } from './routes/vouchersReportsRoutes.ts';
import {
  extractBearerToken,
  hasRegisteredUsers,
  verifySessionToken,
  type AuthTokenClaims,
} from './security/auth.ts';
import { logger } from './security/logger.ts';
import { RateLimiter } from './security/rateLimiter.ts';
import { PayloadTooLargeError, ValidationError } from './security/validation.ts';

export type { ApiRequestContext } from './http/context.ts';

const ROUTE_MODULES = [
  handleAuthRoutes,
  handleMastersRoutes,
  handleVouchersAndReportsRoutes,
  handleTallySyncRoutes,
  handleAiAndTelemetryRoutes,
];

export async function handleApiRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ctx: ApiRequestContext
): Promise<void> {
  const { db, config, tallyClient } = ctx;
  const limiter = ctx.rateLimiter ?? defaultRateLimiter;
  const origin = req.headers.origin;
  const method = (req.method || 'GET').toUpperCase();
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  const ip = getClientIp(req, config.trustProxy);
  const requestId =
    typeof req.headers['x-request-id'] === 'string' && req.headers['x-request-id'].trim()
      ? req.headers['x-request-id'].trim()
      : crypto.randomUUID();

  const meta = {
    requestId,
    startedAt: Date.now(),
    method,
    pathname,
    ip,
    user: null as AuthTokenClaims | null,
    extraHeaders: { 'X-Request-Id': requestId } as Record<string, string>,
  };
  requestMetaMap.set(req, meta);

  if (origin && !isOriginAllowed(origin, config.allowedOrigins)) {
    return sendJson(req, res, 403, { error: `Origin not allowed by CORS policy: ${origin}`, requestId }, config);
  }

  if (method === 'OPTIONS') {
    const corsHeaders = buildCorsHeaders(origin, config.allowedOrigins);
    res.writeHead(204, { 'X-Request-Id': requestId, ...corsHeaders });
    res.end();
    return;
  }

  try {
    // 1. Sliding-window rate limiting on API routes
    if (pathname.startsWith('/api/')) {
      const isAuthRoute = pathname.startsWith('/api/auth/');
      const limit = isAuthRoute ? config.rateLimitAuthMax : config.rateLimitMaxRequests;
      const bucketKey = `${ip}:${isAuthRoute ? 'auth' : 'api'}`;
      const rateResult = limiter.check(bucketKey, limit, config.rateLimitWindowMs);
      meta.extraHeaders['X-RateLimit-Limit'] = String(rateResult.limit);
      meta.extraHeaders['X-RateLimit-Remaining'] = String(rateResult.remaining);
      meta.extraHeaders['X-RateLimit-Reset'] = String(rateResult.resetEpochSeconds);

      if (!rateResult.allowed) {
        return sendJson(
          req,
          res,
          429,
          {
            error: 'Rate limit exceeded. Please retry after the cooldown window.',
            retryAfterSeconds: rateResult.retryAfterSeconds,
            requestId,
          },
          config,
          { 'Retry-After': String(rateResult.retryAfterSeconds) }
        );
      }
    }

    // 2. Bearer JWT session parsing (skip Tally Sync Bridge routes that use TALLY_SYNC_SECRET)
    const bearerToken = isBridgeRoutePath(pathname) ? null : extractBearerToken(req);
    let authUser: AuthTokenClaims | null = null;
    if (bearerToken) {
      authUser = verifySessionToken(bearerToken, config.authJwtSecret);
      if (!authUser) {
        return sendJson(req, res, 401, { error: 'Invalid or expired authentication token', requestId }, config);
      }
      const dbUser = await db.queryOne<{ id: number; is_active: number }>(
        'SELECT id, is_active FROM users WHERE id = ?',
        [authUser.sub]
      );
      if (!dbUser || dbUser.is_active !== 1) {
        return sendJson(req, res, 401, { error: 'User account is disabled or no longer exists', requestId }, config);
      }
      meta.user = authUser;
    }

    const usersExist = await hasRegisteredUsers(db);
    const authEnforced = config.authRequired || usersExist;

    // 3. Role-Based Access Control gate
    if (pathname.startsWith('/api/')) {
      const requiredRoles = getRequiredRolesForRoute(method, pathname);
      if (requiredRoles) {
        if (!authUser && authEnforced) {
          return sendJson(
            req,
            res,
            401,
            { error: 'Authentication required. Sign in with Bearer JWT.', requestId },
            config
          );
        }
        if (authUser && !requiredRoles.includes(authUser.role)) {
          return sendJson(
            req,
            res,
            403,
            {
              error: `Forbidden: role '${authUser.role}' cannot access ${method} ${pathname}. Required: ${requiredRoles.join(', ')}`,
              requestId,
            },
            config
          );
        }
      }
    }

    // 4. Delegate to domain route handlers
    const routeCtx: RouteContext = {
      req,
      res,
      url,
      method,
      pathname,
      db,
      config,
      tallyClient,
      requestId,
      ip,
      authUser,
      usersExist,
      authEnforced,
    };

    for (const handler of ROUTE_MODULES) {
      if (await handler(routeCtx)) {
        return;
      }
    }

    if (pathname.startsWith('/api/')) {
      return sendJson(req, res, 404, { error: `Unknown API route: ${pathname}`, requestId }, config);
    }

    if (serveStaticFile(pathname, res, config.frontendDistDir)) {
      return;
    }

    return sendJson(
      req,
      res,
      200,
      {
        message: 'AI Atlas ERP API server running.',
        domain: config.publicDomain,
        apiBaseUrl: config.apiBaseUrl,
      },
      config
    );
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      logger.warn('payload_too_large', { requestId, method, path: pathname, ip, error: err.message });
      return sendJson(req, res, 413, { error: err.message, requestId }, config);
    }
    if (err instanceof ValidationError) {
      logger.warn('validation_error', { requestId, method, path: pathname, ip, error: err.message });
      return sendJson(req, res, 400, { error: err.message, requestId }, config);
    }
    const errCode = (err as { code?: string } | null)?.code || '';
    const errMsg = err instanceof Error ? err.message : String(err);
    const isDbError =
      errCode.startsWith('ERR_SQLITE') ||
      errCode === 'ECONNREFUSED' ||
      errCode === 'ENOTFOUND' ||
      /^(08|28|3D|57)/.test(errCode) ||
      errMsg.toLowerCase().includes('sqlite') ||
      errMsg.toLowerCase().includes('postgres') ||
      errMsg.toLowerCase().includes('database');
    logger.error('api_unhandled_error', {
      requestId,
      method,
      path: pathname,
      ip,
      code: isDbError ? 'DATABASE_ERROR' : 'INTERNAL_ERROR',
      error: errMsg,
    });
    if (isDbError) {
      return sendJson(
        req,
        res,
        503,
        {
          error: 'ERP database is temporarily unavailable.',
          code: 'DATABASE_ERROR',
          requestId,
          ...(pathname === '/api/health'
            ? { status: 'degraded', databaseConnected: false, copilotReady: false, counts: null }
            : {}),
        },
        config
      );
    }
    return sendJson(req, res, 500, { error: 'Internal server error', requestId }, config);
  }
}

export async function createApiServer(options?: { db?: DbClient; config?: BackendConfig; rateLimiter?: RateLimiter }) {
  const config = options?.config ?? getBackendConfig();
  const db = options?.db ?? (await openDatabase(config.databaseUrl || config.databasePath)).db;
  const tallyClient = new TallyConnectorClient();
  const rateLimiter = options?.rateLimiter ?? new RateLimiter();

  return http.createServer((req, res) => {
    void handleApiRequest(req, res, { db, config, tallyClient, rateLimiter });
  });
}

const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  (async () => {
    const config = getBackendConfig();
    const { db, dialect } = await openDatabase(config.databaseUrl || config.databasePath);
    const server = await createApiServer({ db, config });
    server.listen(config.port, config.host, () => {
      logger.info('server_started', {
        apiBaseUrl: config.apiBaseUrl,
        publicDomain: config.publicDomain,
        nodeEnv: config.nodeEnv,
        port: config.port,
        host: config.host,
        databaseDialect: dialect,
      });
    });
  })().catch((err) => {
    logger.error('server_startup_failed', {
      error: err instanceof Error ? err.message : String(err),
    });
    process.exit(1);
  });
}
