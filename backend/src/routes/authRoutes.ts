import {
  getActiveCompany,
  recordAiAuditLog,
  upsertCompany,
  upsertUser,
  type RoleName,
} from '../../../database/src/index.ts';
import { readJsonBody, sendJson, type RouteContext } from '../http/context.ts';
import {
  assertStrongPassword,
  hashPassword,
  signSessionToken,
  verifyPassword,
} from '../security/auth.ts';
import { logger } from '../security/logger.ts';
import { assertEmail, assertNonEmptyString } from '../security/validation.ts';

interface AuthenticatedUserRow {
  id: number;
  company_id: number;
  full_name: string;
  email: string;
  password_hash: string;
  is_active: number;
  role_name: RoleName;
}

export async function handleAuthRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, method, pathname, db, config, requestId, ip, authUser, usersExist, authEnforced } = ctx;

  if (method === 'GET' && pathname === '/api/auth/status') {
    sendJson(
      req,
      res,
      200,
      {
        authEnabled: authEnforced,
        hasUsers: usersExist,
        requiresBootstrap: !usersExist,
        user: authUser
          ? {
              id: authUser.sub,
              companyId: authUser.companyId,
              role: authUser.role,
              email: authUser.email,
              fullName: authUser.fullName,
            }
          : null,
      },
      config
    );
    return true;
  }

  if (method === 'POST' && pathname === '/api/auth/bootstrap') {
    if (usersExist) {
      sendJson(
        req,
        res,
        409,
        { error: 'Initial Admin user already exists. Sign in via POST /api/auth/login.' },
        config
      );
      return true;
    }

    const body = await readJsonBody<{
      fullName?: string;
      email?: string;
      password?: string;
      phone?: string;
      companyName?: string;
      gstin?: string;
      stateName?: string;
    }>(req);

    const fullName = assertNonEmptyString(body.fullName, 'fullName', 120);
    const email = assertEmail(body.email);
    const password = assertStrongPassword(body.password, 'password');

    let company = await getActiveCompany(db);
    if (!company) {
      const companyName = assertNonEmptyString(body.companyName, 'companyName', 180);
      company = await upsertCompany(db, {
        name: companyName,
        gstin: body.gstin,
        stateName: body.stateName,
      });
    }

    const createdUser = (await upsertUser(db, {
      companyId: company.id,
      roleName: 'Admin',
      fullName,
      email,
      phone: body.phone,
      passwordHash: hashPassword(password),
    })) as {
      id: number;
      company_id: number;
      full_name: string;
      email: string;
      role_name: RoleName;
    };

    const token = signSessionToken(
      {
        sub: createdUser.id,
        companyId: createdUser.company_id,
        role: createdUser.role_name,
        email: createdUser.email,
        fullName: createdUser.full_name,
      },
      config.authJwtSecret
    );

    await recordAiAuditLog(db, {
      companyId: company.id,
      userId: createdUser.id,
      module: 'auth',
      action: 'bootstrap_admin',
      outputSummary: `Bootstrapped Admin user ${createdUser.email}`,
      referencedEntityType: 'users',
      referencedEntityId: String(createdUser.id),
    });

    sendJson(
      req,
      res,
      201,
      {
        token,
        user: {
          id: createdUser.id,
          companyId: createdUser.company_id,
          role: createdUser.role_name,
          email: createdUser.email,
          fullName: createdUser.full_name,
        },
        company,
      },
      config
    );
    return true;
  }

  if (method === 'POST' && pathname === '/api/auth/login') {
    const body = await readJsonBody<{ email?: string; password?: string }>(req);
    const email = assertEmail(body.email);
    const password = assertNonEmptyString(body.password, 'password', 128);

    const userRow = await db.queryOne<AuthenticatedUserRow>(
      `SELECT u.id, u.company_id, u.full_name, u.email, u.password_hash, u.is_active, r.name as role_name
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE LOWER(u.email) = LOWER(?)`,
      [email]
    );

    if (!userRow || userRow.is_active !== 1 || !verifyPassword(password, userRow.password_hash)) {
      logger.warn('auth_login_failed', { requestId, email, ip });
      sendJson(req, res, 401, { error: 'Invalid email or password', requestId }, config);
      return true;
    }

    const token = signSessionToken(
      {
        sub: userRow.id,
        companyId: userRow.company_id,
        role: userRow.role_name,
        email: userRow.email,
        fullName: userRow.full_name,
      },
      config.authJwtSecret
    );

    await recordAiAuditLog(db, {
      companyId: userRow.company_id,
      userId: userRow.id,
      module: 'auth',
      action: 'login',
      outputSummary: `Authenticated ${userRow.role_name} session for ${userRow.email}`,
      referencedEntityType: 'users',
      referencedEntityId: String(userRow.id),
    });

    sendJson(
      req,
      res,
      200,
      {
        token,
        user: {
          id: userRow.id,
          companyId: userRow.company_id,
          role: userRow.role_name,
          email: userRow.email,
          fullName: userRow.full_name,
        },
      },
      config
    );
    return true;
  }

  if (method === 'POST' && pathname === '/api/auth/logout') {
    logger.info('auth_logout', { requestId, userId: authUser?.sub ?? null, ip });
    sendJson(req, res, 200, { ok: true }, config);
    return true;
  }

  if (method === 'GET' && pathname === '/api/auth/me') {
    if (!authUser) {
      sendJson(req, res, 401, { error: 'Authentication required', requestId }, config);
      return true;
    }
    sendJson(
      req,
      res,
      200,
      {
        user: {
          id: authUser.sub,
          companyId: authUser.companyId,
          role: authUser.role,
          email: authUser.email,
          fullName: authUser.fullName,
        },
      },
      config
    );
    return true;
  }

  return false;
}
