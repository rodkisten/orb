/**
 * Orb Efficiency Engine - Git Cache
 * Caches git operations and commit history
 */

import { LRUCache } from './cache.ts';

/**
 * Git operation types
 */
export type GitOperationType =
  | 'status'
  | 'diff'
  | 'log'
  | 'branch'
  | 'remote'
  | 'commit'
  | 'tree'
  | 'blob';

/**
 * Git cache entry
 */
export interface GitCacheEntry {
  operation: GitOperationType;
  key: string;
  result: unknown;
  timestamp: number;
  ttl?: number;
}

/**
 * Git cache for caching git operations
 */
export class GitCache {
  private cache: LRUCache<GitCacheEntry> = new LRUCache(100);
  private defaultTTL: number = 30_000; // 30 seconds
  private counters = { hits: 0, misses: 0 };

  /**
   * Get cached git result
   */
  get(operation: GitOperationType, key: string): unknown | undefined {
    const entry = this.cache.get(`${operation}:${key}`);
    if (!entry) {
      this.counters.misses++;
      return undefined;
    }

    if (this.isExpired(entry)) {
      this.cache.delete(`${operation}:${key}`);
      this.counters.misses++;
      return undefined;
    }

    this.counters.hits++;
    return entry.result;
  }

  /**
   * Cumulative hit/miss counters for observability.
   */
  hits(): { hits: number; misses: number } {
    return { ...this.counters };
  }

  /**
   * Set cached git result
   */
  set(operation: GitOperationType, key: string, result: unknown, ttl?: number): void {
    this.cache.set(`${operation}:${key}`, {
      operation,
      key,
      result,
      timestamp: Date.now(),
      ttl: ttl ?? this.defaultTTL,
    });
  }

  /**
   * Check if entry is expired
   */
  private isExpired(entry: GitCacheEntry): boolean {
    if (!entry.ttl) return false;
    return Date.now() - entry.timestamp > entry.ttl;
  }

  /**
   * Delete cached result
   */
  delete(operation: GitOperationType, key: string): boolean {
    return this.cache.delete(`${operation}:${key}`);
  }

  /**
   * Clear cache
   */
  clear(): void {
    this.cache.clear();
  }

  /**
   * Get cache size
   */
  size(): number {
    return this.cache.size();
  }

  /**
   * Get stats
   */
  stats(): { total: number; entries: Map<string, GitCacheEntry> } {
    return {
      total: this.cache.size(),
      entries: new Map(this.cache.entries()),
    };
  }
}

/**
 * Create git cache instance
 */
export function createGitCache(): GitCache {
  return new GitCache();
}
