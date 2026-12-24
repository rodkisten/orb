/**
 * Orb Efficiency Engine - Cache Module
 * Provides caching utilities for reducing redundant operations
 */

/**
 * Cache entry with metadata
 */
interface CacheEntry<T> {
  value: T;
  timestamp: number;
  hits: number;
  ttl?: number;
}

/**
 * Generic cache with TTL support
 */
export class EfficiencyCache<T> {
  private cache: Map<string, CacheEntry<T>> = new Map();
  private defaultTTL: number = 5_000; // 5 seconds
  private counters = { hits: 0, misses: 0 };

  /**
   * Get value from cache
   */
  get(key: string): T | undefined {
    const entry = this.cache.get(key);
    if (!entry) {
      this.counters.misses++;
      return undefined;
    }

    entry.hits++;
    if (this.isExpired(entry)) {
      this.cache.delete(key);
      this.counters.misses++;
      return undefined;
    }

    this.counters.hits++;
    return entry.value;
  }

  /**
   * Cumulative hit/miss counters. `misses` counts every lookup that did not
   * return a value, including absent and expired keys.
   */
  hits(): { hits: number; misses: number } {
    return { ...this.counters };
  }

  /**
   * Set value in cache
   */
  set(key: string, value: T, ttl?: number): void {
    this.cache.set(key, {
      value,
      timestamp: Date.now(),
      hits: 0,
      ttl: ttl ?? this.defaultTTL,
    });
  }

  /**
   * Check if entry is expired
   */
  private isExpired(entry: CacheEntry<T>): boolean {
    if (!entry.ttl) return false;
    return Date.now() - entry.timestamp > entry.ttl;
  }

  /**
   * Delete entry from cache
   */
  delete(key: string): boolean {
    return this.cache.delete(key);
  }

  /**
   * Clear all entries
   */
  clear(): void {
    this.cache.clear();
  }

  /**
   * Get cache size
   */
  size(): number {
    return this.cache.size;
  }

  /**
   * Cleanup expired entries
   */
  cleanup(): void {
    for (const [key, entry] of this.cache.entries()) {
      if (this.isExpired(entry)) {
        this.cache.delete(key);
      }
    }
  }

  /**
   * Iterate over non-expired cache entries, exposing underlying values
   */
  *entries(): IterableIterator<[string, T]> {
    for (const [key, entry] of this.cache.entries()) {
      if (!this.isExpired(entry)) {
        yield [key, entry.value];
      }
    }
  }

  /**
   * Get cache stats
   */
  stats(): { total: number; hits: number; entries: Map<string, CacheEntry<T>> } {
    let hits = 0;
    for (const entry of this.cache.values()) {
      hits += entry.hits;
    }
    return { total: this.cache.size, hits, entries: new Map(this.cache) };
  }
}

/**
 * LRU Cache with max size
 */
export class LRUCache<T> {
  private cache: Map<string, CacheEntry<T>> = new Map();
  private maxSize: number = 100;

  constructor(maxSize: number = 100) {
    this.maxSize = maxSize;
  }

  get(key: string): T | undefined {
    const entry = this.cache.get(key);
    if (!entry) return undefined;

    this.cache.delete(key);
    this.cache.set(key, entry);
    entry.hits++;

    return entry.value;
  }

  set(key: string, value: T): void {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    }

    this.cache.set(key, {
      value,
      timestamp: Date.now(),
      hits: 0,
    });

    // Evict oldest if over capacity
    if (this.cache.size > this.maxSize) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) this.cache.delete(oldestKey);
    }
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

  /**
   * Iterate over cache entries, exposing underlying values.
   */
  *entries(): IterableIterator<[string, T]> {
    for (const [key, entry] of this.cache.entries()) {
      yield [key, entry.value];
    }
  }
}

/**
 * Memoization helper
 */
export function memoize<T extends (...args: any[]) => any>(fn: T): T {
  const cache = new Map<string, ReturnType<T>>();

  const memoized = (...args: Parameters<T>): ReturnType<T> => {
    const key = JSON.stringify(args);
    if (cache.has(key)) {
      return cache.get(key) as ReturnType<T>;
    }

    const result = fn(...args);
    cache.set(key, result);
    return result;
  };

  memoized.clear = () => cache.clear();
  memoized.delete = (key: Parameters<T>) => cache.delete(JSON.stringify(key));

  return memoized as unknown as T;
}
