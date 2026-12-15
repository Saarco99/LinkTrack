export interface RateLimitRule {
  /** Requests allowed per window and key. */
  limit: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  /** Whole seconds until the key's window resets; for the Retry-After header. */
  retryAfterSeconds: number;
}

export interface RateLimiter {
  hit(key: string): RateLimitResult;
}

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * A fixed-window counter kept in memory. It suits a single-process self-host:
 * each process counts on its own and counts reset on restart. Past `maxKeys`
 * keys it drops expired windows first, then the oldest ones, so a flood of
 * distinct keys cannot grow memory without bound.
 */
export function createRateLimiter(
  rule: RateLimitRule,
  options: { maxKeys?: number; now?: () => number } = {},
): RateLimiter {
  const maxKeys = options.maxKeys ?? 10_000;
  const now = options.now ?? Date.now;
  const buckets = new Map<string, Bucket>();

  function makeRoom(at: number) {
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= at) buckets.delete(key);
    }
    for (const key of buckets.keys()) {
      if (buckets.size < maxKeys) break;
      buckets.delete(key);
    }
  }

  return {
    hit(key) {
      const at = now();
      let bucket = buckets.get(key);
      if (!bucket || bucket.resetAt <= at) {
        if (!bucket && buckets.size >= maxKeys) makeRoom(at);
        bucket = { count: 0, resetAt: at + rule.windowMs };
        buckets.set(key, bucket);
      }
      bucket.count += 1;
      return {
        allowed: bucket.count <= rule.limit,
        retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - at) / 1000)),
      };
    },
  };
}
