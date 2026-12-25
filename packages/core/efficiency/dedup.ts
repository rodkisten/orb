/**
 * Orb Efficiency Engine - Dedup Module
 * Removes duplicate requests to reduce token consumption and redundant processing
 */

interface CacheEntry {
  value: unknown;
  timestamp: number;
}

/**
 * Generic response/request deduplication cache with TTL and size bound.
 */
export class DedupCache {
  private cache: Map<string, CacheEntry> = new Map();
  private ttl: number;
  private maxSize: number;
  private counters = { hits: 0, misses: 0 };

  constructor(ttl: number = 60_000, maxSize: number = 1000) {
    this.ttl = ttl;
    this.maxSize = maxSize;
  }

  private isExpired(entry: CacheEntry): boolean {
    return Date.now() - entry.timestamp > this.ttl;
  }

  /**
   * Get cached value, returning undefined when absent or expired.
   */
  get<T = unknown>(key: string): T | undefined {
    const entry = this.cache.get(key);
    if (!entry) {
      this.counters.misses++;
      return undefined;
    }
    if (this.isExpired(entry)) {
      this.cache.delete(key);
      this.counters.misses++;
      return undefined;
    }
    this.counters.hits++;
    return entry.value as T;
  }

  /**
   * Cumulative hit/miss counters for observability.
   */
  hits(): { hits: number; misses: number } {
    return { ...this.counters };
  }

  /**
   * Store a value and evict the oldest entry when over capacity.
   */
  set(key: string, value: unknown): void {
    this.cache.set(key, { value, timestamp: Date.now() });
    if (this.cache.size > this.maxSize) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
  }

  /**
   * String helpers for HTTP body caching.
   */
  getString(key: string): string | undefined {
    return this.get<string>(key);
  }

  setString(key: string, value: string): void {
    this.set(key, value);
  }

  has(key: string): boolean {
    return this.get(key) !== undefined;
  }

  delete(key: string): boolean {
    return this.cache.delete(key);
  }

  clear(): void {
    this.cache.clear();
  }

  size(): number {
    return this.cache.size;
  }

  cleanup(): void {
    for (const [key, entry] of this.cache.entries()) {
      if (this.isExpired(entry)) this.cache.delete(key);
    }
  }
}

/**
 * Deduplication middleware for an HTTP-style handler. Only GET requests are
 * deduplicated. Typed generically so it is not tied to a specific fetch
 * implementation.
 */
export function createDedupMiddleware<TReq extends { method: string; url: string }, TRes>(
  dedupCache: DedupCache = new DedupCache(),
): (request: TReq, next: (req: TReq) => Promise<TRes>) => Promise<TRes> {
  return async (request, next) => {
    if (request.method !== 'GET') {
      return next(request);
    }
    const key = `GET:${request.url}`;
    const cached = dedupCache.get<TRes>(key);
    if (cached !== undefined) {
      return cached;
    }
    const response = await next(request);
    dedupCache.set(key, response);
    return response;
  };
}
