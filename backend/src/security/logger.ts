export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  message: string;
  requestId?: string;
  method?: string;
  path?: string;
  status?: number;
  durationMs?: number;
  clientIp?: string;
  userId?: number | null;
  role?: string;
  [key: string]: unknown;
}

const SENSITIVE_KEY_PATTERN = /pass(word|phrase)?|secret|token|authorization|jwt|cookie|api[-_]?key/i;

export function redactSensitiveMeta(
  value: unknown,
  seen = new WeakSet<object>()
): unknown {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Error) {
    return { name: value.name, message: value.message };
  }
  if (seen.has(value)) return '[Circular]';
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveMeta(item, seen));
  }

  const sanitized: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) {
      sanitized[k] = '[REDACTED]';
    } else {
      sanitized[k] = redactSensitiveMeta(v, seen);
    }
  }
  return sanitized;
}

function emit(level: LogLevel, message: string, meta?: Record<string, unknown>): void {
  const cleanMeta = meta ? (redactSensitiveMeta(meta) as Record<string, unknown>) : {};
  const entry: LogEntry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...cleanMeta,
  };
  const line = JSON.stringify(entry);
  if (level === 'ERROR') {
    console.error(line);
  } else if (level === 'WARN') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export const logger = {
  info: (message: string, meta?: Record<string, unknown>) => emit('INFO', message, meta),
  warn: (message: string, meta?: Record<string, unknown>) => emit('WARN', message, meta),
  error: (message: string, meta?: Record<string, unknown>) => emit('ERROR', message, meta),
};
