export class ValidationError extends Error {
  readonly details: string[];

  constructor(message: string, details: string[] = []) {
    super(message);
    this.name = 'ValidationError';
    this.details = details.length > 0 ? details : [message];
  }
}

export class PayloadTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`Request body exceeds maximum allowed size of ${maxBytes} bytes`);
    this.name = 'PayloadTooLargeError';
  }
}

const INDIAN_GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

export function assertNonEmptyString(value: unknown, field: string, maxLen = 240): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ValidationError(`${field} must be a non-empty string`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLen) {
    throw new ValidationError(`${field} must not exceed ${maxLen} characters`);
  }
  return trimmed;
}

export function assertEmail(value: unknown, field = 'email'): string {
  const email = assertNonEmptyString(value, field, 160).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ValidationError(`${field} must be a valid email address`);
  }
  return email;
}

export function assertEnum<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new ValidationError(`${field} must be one of: ${allowed.join(', ')}`);
  }
  return value as T;
}

export function assertFiniteNumber(
  value: unknown,
  field: string,
  options?: { min?: number; max?: number }
): number {
  const num = Number(value);
  if (!Number.isFinite(num)) {
    throw new ValidationError(`${field} must be a valid finite number`);
  }
  if (options?.min !== undefined && num < options.min) {
    throw new ValidationError(`${field} must be >= ${options.min}`);
  }
  if (options?.max !== undefined && num > options.max) {
    throw new ValidationError(`${field} must be <= ${options.max}`);
  }
  return num;
}

export function assertPositiveIntId(value: unknown, field = 'id'): number {
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) {
    throw new ValidationError(`${field} must be a positive integer`);
  }
  return num;
}

export function assertOptionalGstin(value: unknown, field = 'gstin'): string {
  if (value === undefined || value === null || String(value).trim() === '') return '';
  const gstin = String(value).trim().toUpperCase();
  if (!INDIAN_GSTIN_REGEX.test(gstin)) {
    throw new ValidationError(`${field} must be a valid 15-character Indian GSTIN`);
  }
  return gstin;
}

export function assertIsoDate(value: unknown, field = 'date'): string {
  const str = assertNonEmptyString(value, field, 32);
  if (!/^\d{4}-\d{2}-\d{2}/.test(str)) {
    throw new ValidationError(`${field} must be in YYYY-MM-DD format`);
  }
  return str.slice(0, 10);
}
