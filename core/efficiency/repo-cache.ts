/**
 * Orb Efficiency Engine - Repository Cache
 * Caches repository state and metadata
 */

import { LRUCache } from "./cache.ts";

/**
 * Repository metadata
 */
export interface RepositoryMetadata {
  id: string;
  name: string;
  path: string;
  defaultBranch: string;
  remotes: Map<string, string>;
  lastUpdated: number;
}

/**
 * Repository cache for caching repo metadata and state
 */
export class RepositoryCache {
  private metadataCache: LRUCache<RepositoryMetadata> = new LRUCache(50);
  private stateCache: Map<string, { timestamp: number; data: unknown }> =
    new Map();

  /**
   * Get repository metadata
   */
  getMetadata(repoId: string): RepositoryMetadata | undefined {
    return this.metadataCache.get(repoId);
  }

  /**
   * Set repository metadata
   */
  setMetadata(repoId: string, metadata: RepositoryMetadata): void {
    this.metadataCache.set(repoId, metadata);
  }

  /**
   * Get repository state
   */
  getState(repoId: string, key: string): unknown | undefined {
    const state = this.stateCache.get(`${repoId}:${key}`);
    if (!state) return undefined;

    // Check if expired (5 minute TTL)
    if (Date.now() - state.timestamp > 5 * 60 * 1000) {
      this.stateCache.delete(`${repoId}:${key}`);
      return undefined;
    }

    return state.data;
  }

  /**
   * Set repository state
   */
  setState(repoId: string, key: string, data: unknown): void {
    this.stateCache.set(`${repoId}:${key}`, {
      timestamp: Date.now(),
      data,
    });
  }

  /**
   * Delete repository from cache
   */
  delete(repoId: string): void {
    this.metadataCache.delete(repoId);

    for (const key of this.stateCache.keys()) {
      if (key.startsWith(`${repoId}:`)) {
        this.stateCache.delete(key);
      }
    }
  }

  /**
   * Clear all caches
   */
  clear(): void {
    this.metadataCache.clear();
    this.stateCache.clear();
  }

  /**
   * Get cache size
   */
  size(): { metadata: number; state: number } {
    return {
      metadata: this.metadataCache.size(),
      state: this.stateCache.size,
    };
  }

  /**
   * Cleanup expired state entries
   */
  cleanup(): void {
    const now = Date.now();
    for (const [key, entry] of this.stateCache.entries()) {
      if (now - entry.timestamp > 5 * 60 * 1000) {
        this.stateCache.delete(key);
      }
    }
  }
}

/**
 * Create repository cache instance
 */
export function createRepositoryCache(): RepositoryCache {
  return new RepositoryCache();
}
