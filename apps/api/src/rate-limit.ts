/** Per-agent/IP token-bucket rate limiter (PRJ-5861). In-memory per Worker isolate; edge-level limits are fast-follow. */

interface Bucket {
  tokens: number;
  updatedAt: number;
}

export interface TokenBucketConfig {
  capacity: number;
  refillPerSecond: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export class TokenBucketLimiter {
  private buckets = new Map<string, Bucket>();
  private now: () => number;
  private maxKeys: number;

  constructor(opts: { now?: () => number; maxKeys?: number } = {}) {
    this.now = opts.now ?? (() => Date.now());
    this.maxKeys = opts.maxKeys ?? 10_000;
  }

  consume(bucket: string, actor: string, cfg: TokenBucketConfig): RateLimitDecision {
    const capacity = Math.max(1, cfg.capacity);
    const refill = Math.max(0.0001, cfg.refillPerSecond);
    const key = `${bucket}:${actor}`;
    const t = this.now();
    let b = this.buckets.get(key);
    if (!b) {
      if (this.buckets.size >= this.maxKeys) {
        // Drop the oldest entry deterministically to bound memory.
        const first = this.buckets.keys().next().value;
        if (first !== undefined) this.buckets.delete(first);
      }
      b = { tokens: capacity, updatedAt: t };
      this.buckets.set(key, b);
    } else {
      const elapsedSec = Math.max(0, (t - b.updatedAt) / 1000);
      b.tokens = Math.min(capacity, b.tokens + elapsedSec * refill);
      b.updatedAt = t;
    }
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return { allowed: true, remaining: Math.floor(b.tokens), retryAfterSeconds: 0 };
    }
    const retryAfterSeconds = Math.max(1, Math.ceil((1 - b.tokens) / refill));
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }

  reset() {
    this.buckets.clear();
  }
}
