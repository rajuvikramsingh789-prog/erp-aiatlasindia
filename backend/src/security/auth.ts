import crypto from 'node:crypto';
import type http from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import type { RoleName } from '../../../database/src/index.ts';
import { ValidationError } from './validation.ts';

export interface AuthTokenClaims {
  sub: number;
  companyId: number;
  role: RoleName;
  email: string;
  fullName: string;
  iat: number;
  exp: number;
}

const VALID_ROLES = new Set<RoleName>(['Admin', 'Accountant', 'Inventory Manager']);
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;
const WEAK_PASSWORDS = new Set([
  'password',
  'password123',
  '12345678',
  '123456789',
  'qwerty123',
  'admin123',
]);

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function base64UrlDecode(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64');
}

/**
 * Validates minimum password complexity before hashing and storing credentials.
 */
export function assertStrongPassword(rawPassword: unknown, field = 'password'): string {
  if (typeof rawPassword !== 'string') {
    throw new ValidationError(`${field} must be a non-empty string`);
  }
  if (rawPassword.length < 8 || rawPassword.length > 128) {
    throw new ValidationError(`${field} must be between 8 and 128 characters`);
  }
  if (rawPassword.trim().length < 8 || WEAK_PASSWORDS.has(rawPassword.toLowerCase())) {
    throw new ValidationError(`${field} is too weak; choose a stronger passphrase`);
  }
  return rawPassword;
}

/**
 * Hashes a user password with a random 16-byte salt using Node's native scrypt KDF.
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, SCRYPT_PARAMS).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

/**
 * Verifies a plaintext password against a stored scrypt hash in constant time.
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex || !/^[0-9a-f]+$/i.test(hashHex) || hashHex.length !== 128) return false;
  const derived = crypto.scryptSync(password, salt, 64, SCRYPT_PARAMS);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

/**
 * Signs an HMAC-SHA256 JWT session token.
 */
export function signSessionToken(
  payload: Omit<AuthTokenClaims, 'iat' | 'exp'>,
  secret: string,
  ttlSeconds = 60 * 60 * 12
): string {
  if (!secret || secret.length < 16) {
    throw new Error('Cannot sign JWT with an empty or undersized signing key');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const claims: AuthTokenClaims = {
    ...payload,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadB64 = base64UrlEncode(JSON.stringify(claims));
  const signingInput = `${headerB64}.${payloadB64}`;
  const sig = crypto.createHmac('sha256', secret).update(signingInput).digest();
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

/**
 * Verifies an HMAC-SHA256 JWT token (including header algorithm check) in constant time.
 */
export function verifySessionToken(token: string, secret: string): AuthTokenClaims | null {
  if (!secret) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;

  try {
    const header = JSON.parse(base64UrlDecode(headerB64).toString('utf-8')) as {
      alg?: string;
      typ?: string;
    };
    if (header.alg !== 'HS256' || (header.typ && header.typ !== 'JWT')) {
      return null;
    }
  } catch {
    return null;
  }

  const signingInput = `${headerB64}.${payloadB64}`;
  const expectedSig = crypto.createHmac('sha256', secret).update(signingInput).digest();
  let providedSig: Buffer;
  try {
    providedSig = base64UrlDecode(sigB64);
  } catch {
    return null;
  }
  if (expectedSig.length !== providedSig.length) return null;
  if (!crypto.timingSafeEqual(expectedSig, providedSig)) return null;

  try {
    const claims = JSON.parse(base64UrlDecode(payloadB64).toString('utf-8')) as AuthTokenClaims;
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      typeof claims.sub !== 'number' ||
      !Number.isInteger(claims.sub) ||
      claims.sub <= 0 ||
      !VALID_ROLES.has(claims.role) ||
      typeof claims.exp !== 'number' ||
      !Number.isFinite(claims.exp) ||
      claims.exp <= nowSec ||
      (typeof claims.iat === 'number' && claims.iat > nowSec + 300)
    ) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
}

export function extractBearerToken(req: http.IncomingMessage): string {
  const auth = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

export function hasRegisteredUsers(db: DatabaseSync): boolean {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  return row.cnt > 0;
}
