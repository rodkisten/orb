/**
 * Orb Efficiency Engine - Workspace Memory Cache
 * Caches workspace state to reduce redundant file operations
 */

import { EfficiencyCache } from "./cache.ts";
import { WorkspaceIndexer, type WorkspaceIndex } from "./index-workspaces.ts";

/**
 * Workspace cache entry type
 */
export type WorkspaceCacheEntry = {
  files: Map<string, { content: string; size: number; hash: string }>;
  metadata: { lastAccessed: number; accessedCount: number };
};

/**
 * Workspace memory cache with deduplication support
 */
export class WorkspaceMemoryCache {
  private cache: EfficiencyCache<WorkspaceCacheEntry> = new EfficiencyCache();
  private indexer: WorkspaceIndexer = new WorkspaceIndexer();
  private maxSize: number = 50;
  private entryCount: number = 0;

  constructor(maxSize: number = 50) {
    this.maxSize = maxSize;
  }

  /**
   * Get cached workspace state
   */
  get(workspaceId: string): WorkspaceCacheEntry | undefined {
    const entry = this.cache.get(workspaceId);
    if (entry) {
      entry.metadata.lastAccessed = Date.now();
      entry.metadata.accessedCount++;
    }
    return entry;
  }

  /**
   * Set workspace state in cache
   */
  set(workspaceId: string, entry: WorkspaceCacheEntry): void {
    this.cache.set(workspaceId, entry);
    this.entryCount++;

    // Evict oldest if over capacity
    if (this.entryCount > this.maxSize) {
      this.evictOldest();
    }
  }

  /**
   * Evict the oldest entry
   */
  private evictOldest(): void {
    let oldestKey: string | undefined;
    let oldestTime = Infinity;

    for (const [key, entry] of this.cache.entries()) {
      if (entry.metadata.lastAccessed < oldestTime) {
        oldestTime = entry.metadata.lastAccessed;
        oldestKey = key;
      }
    }

    if (oldestKey) {
      this.cache.delete(oldestKey);
      this.entryCount--;
    }
  }

  /**
   * Delete workspace from cache
   */
  delete(workspaceId: string): boolean {
    return this.cache.delete(workspaceId);
  }

  /**
   * Clear all cached workspaces
   */
  clear(): void {
    this.cache.clear();
    this.entryCount = 0;
  }

  /**
   * Get cache stats
   */
  stats(): {
    size: number;
    maxSize: number;
    entries: Map<string, WorkspaceCacheEntry>;
  } {
    return {
      size: this.cache.size(),
      maxSize: this.maxSize,
      entries: new Map(this.cache.entries()),
    };
  }

  /**
   * Create index for workspace
   */
  createIndex(workspaceId: string, projectRoot: string): WorkspaceIndex {
    return this.indexer.createIndex(workspaceId, projectRoot);
  }

  /**
   * Get workspace index
   */
  getIndex(workspaceId: string): WorkspaceIndex | undefined {
    return this.indexer.getIndex(workspaceId);
  }

  /**
   * Index a file in the workspace
   */
  addFileToIndex(
    workspaceId: string,
    path: string,
    size: number,
    hash: string,
  ): void {
    this.indexer.addFile(workspaceId, path, size, hash);
  }
}

/**
 * Create workspace memory cache factory
 */
export function createWorkspaceMemoryCache(
  maxSize?: number,
): WorkspaceMemoryCache {
  return new WorkspaceMemoryCache(maxSize);
}
