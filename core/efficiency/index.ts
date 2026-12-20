/**
 * Orb Efficiency Engine - Core Exports
 * Centralized exports for all efficiency modules
 */

// Cache module
export { EfficiencyCache, LRUCache, memoize } from './cache';

// Deduplication module
export { DedupCache, createDedupMiddleware } from './dedup';

// Trimming module
export { trimTail, trimHead, trimSmart, estimateTokens, type TrimOptions } from './trim';

// Observation module
export { Observer, type Metrics } from './observe';

// Workspace indexing module
export { WorkspaceIndexer, type WorkspaceIndex } from './index-workspaces';

// Workspace cache module
export {
  WorkspaceMemoryCache,
  createWorkspaceMemoryCache,
  type WorkspaceCacheEntry,
} from './workspace-cache';

// Repository cache module
export { RepositoryCache, createRepositoryCache, type RepositoryMetadata } from './repo-cache';

// Git cache module
export { GitCache, createGitCache, type GitOperationType, type GitCacheEntry } from './git-cache';

// Job batching module
export { JobBatcher, createJobBatcher, type JobRequest, type BatchResult } from './job-batch';

// Telemetry module
export {
  Telemetry,
  createTelemetry,
  type TelemetryConfig,
  type MetricPoint,
  type MetricType,
} from './telemetry';

// Reply optimization module
export {
  ReplyOptimizer,
  createReplyOptimizer,
  type ReplyRequest,
  type ReplyResult,
  type ReplyCacheEntry,
} from './reply';
