/**
 * Orb Efficiency Engine - Core Exports
 * Centralized exports for all efficiency modules
 */

// Cache module
export { EfficiencyCache, LRUCache, memoize } from "./cache.ts";

// Deduplication module
export { DedupCache, createDedupMiddleware } from "./dedup.ts";

// Trimming module
export {
  trimTail,
  trimHead,
  trimSmart,
  estimateTokens,
  type TrimOptions,
} from "./trim.ts";

// Observation module
export { Observer, type Metrics } from "./observe.ts";

// Workspace indexing module
export { WorkspaceIndexer, type WorkspaceIndex } from "./index-workspaces.ts";

// Workspace cache module
export {
  WorkspaceMemoryCache,
  createWorkspaceMemoryCache,
  type WorkspaceCacheEntry,
} from "./workspace-cache.ts";

// Repository cache module
export {
  RepositoryCache,
  createRepositoryCache,
  type RepositoryMetadata,
} from "./repo-cache.ts";

// Git cache module
export {
  GitCache,
  createGitCache,
  type GitOperationType,
  type GitCacheEntry,
} from "./git-cache.ts";

// Job batching module
export {
  JobBatcher,
  createJobBatcher,
  type JobRequest,
  type BatchResult,
} from "./job-batch.ts";

// Telemetry module
export {
  Telemetry,
  createTelemetry,
  type TelemetryConfig,
  type MetricPoint,
  type MetricType,
} from "./telemetry.ts";

// Reply optimization module
export {
  ReplyOptimizer,
  createReplyOptimizer,
  type ReplyRequest,
  type ReplyResult,
  type ReplyCacheEntry,
} from "./reply.ts";
