export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetEpochSeconds: number;
  retryAfterSeconds: number;
}

interface Bucket {
  count: number;
  resetAtMs: number;
}

/**
 * Bounded in-memory fixed-window rate limiter keyed by client IP and route tier.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly cleanupTimer: ReturnType<typeof setInterval>;
  private readonly maxBuckets: number;

  constructor(cleanupIntervalMs = 60_000, maxBuckets = 10_000) {
    this.maxBuckets = Math.max(100, maxBuckets);
    this.cleanupTimer = setInterval(() => {
      this.purgeExpired(Date.now());
    }, cleanupIntervalMs);
    this.cleanupTimer.unref();
  }

  private purgeExpired(now: number): void {
    for (const [key, bucket] of this.buckets.entries()) {
      if (bucket.resetAtMs <= now) {
        this.buckets.delete(key);
      }
    }
  }

  check(key: string, limit: number, windowMs: number): RateLimitResult {
    const now = Date.now();
    const existing = this.buckets.get(key);

    if (!existing || existing.resetAtMs <= now) {
      if (!existing && this.buckets.size >= this.maxBuckets) {
        this.purgeExpired(now);
        while (this.buckets.size >= this.maxBuckets) {
          const oldestKey = this.buckets.keys().next().value;
          if (oldestKey === undefined) break;
          this.buckets.delete(oldestKey);
        }
      }
      const resetAtMs = now + windowMs;
      this.buckets.set(key, { count: 1, resetAtMs });
      return {
        allowed: true,
        limit,
        remaining: Math.max(0, limit - 1),
        resetEpochSeconds: Math.ceil(resetAtMs / 1000),
        retryAfterSeconds: 0,
      };
    }

    existing.count += 1;
    const remaining = Math.max(0, limit - existing.count);
    const allowed = existing.count <= limit;
    const retryAfterSeconds = allowed ? 0 : Math.max(1, Math.ceil((existing.resetAtMs - now) / 1000));

    return {
      allowed,
      limit,
      remaining,
      resetEpochSeconds: Math.ceil(existing.resetAtMs / 1000),
      retryAfterSeconds,
    };
  }

  size(): number {
    return this.buckets.size;
  }

  reset(): void {
    this.buckets.clear();
  }

  destroy(): void {
    clearInterval(this.cleanupTimer);
    this.buckets.clear();
  }
}
