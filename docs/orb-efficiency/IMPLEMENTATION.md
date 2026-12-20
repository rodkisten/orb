# Orb Efficiency Engine — Implementation

## Overview

Reusable building blocks intended to reduce token consumption, redundant MCP calls, data
transfer, execution time, and human intervention in AI-assisted development sessions.

This change ships the modules plus **two real integrations** (GET dedup in the service
transport and a read-through cache for workspace resume). The remaining caches are available
but intentionally not yet wired — see [Integration status](#integration-status).

## Modules (`core/efficiency/`)

| Module                | Purpose                                                       |
| --------------------- | ------------------------------------------------------------- |
| `cache.ts`            | `EfficiencyCache` (TTL), `LRUCache` (size-bound), `memoize`   |
| `dedup.ts`            | `DedupCache` (TTL + size-bound) and generic dedup middleware  |
| `trim.ts`             | Response payload trimming (`trimHead`/`trimTail`/`trimSmart`) |
| `observe.ts`          | Lightweight usage observer (`Observer`)                       |
| `index-workspaces.ts` | Workspace index (`WorkspaceIndexer`) with fast lookup         |
| `workspace-cache.ts`  | `WorkspaceMemoryCache` layer over the indexer                 |
| `repo-cache.ts`       | `RepositoryCache` for repository metadata/state               |
| `git-cache.ts`        | `GitCache` for git operation results                          |
| `job-batch.ts`        | `JobBatcher` request batcher (skeleton handler)               |
| `telemetry.ts`        | `Telemetry` collector for token/call metrics                  |
| `reply.ts`            | `ReplyOptimizer` compact-reply helpers                        |
| `index.ts`            | Barrel export                                                 |

Internal imports use explicit `.ts` extensions so the modules can be loaded directly by
Node (`--experimental-strip-types`), matching the `apps/api` convention.

## Integrations

**Active**

- **`core/transport/service-http.ts`** — optional GET deduplication. Register a cache with
  `setDedupCache(cache)` (`undefined` disables it); repeated GET requests (undefined body)
  within the cache TTL are served from cache. POST requests are never deduplicated (they may
  carry side effects), and the GET/POST contract (`method`/`body`) is unchanged.
- **`apps/api/src/mcp/workspace-memory.ts`** — `workspace_resume` is a read-through cache
  over the latest D1 checkpoint. `workspace_checkpoint` invalidates the entry on a
  confirmed write, so a superseded revision is never served.
- **`core/contracts.ts`** — `replyCompact` added alongside `reply`.
- **`apps/api/src/mcp/shared.ts`** — `replyCompact` re-exported.

**Available, not yet wired**

These require a live origin (populate-on-read against GitHub/git) or a real batch dispatch
(`JobBatcher.processBatch` is still a skeleton that resolves without executing work). Wiring
them prematurely would add dead code or fake job results.

- `RepositoryCache` — `repository-foundation.ts`
- `GitCache` — `git.ts`
- `JobBatcher` — `job-engine.ts`
- `WorkspaceMemoryCache` / `WorkspaceIndexer` — richer workspace indexing

## Validation

- `pnpm -r --if-present typecheck` — passes (15 packages).
- `pnpm --filter @orb/core test` — 22 passing, including `efficiency/efficiency.test.mjs`
  (every module) and `transport/service-http.test.mjs` (POST contract + GET dedup).
- `pnpm --filter @orb/api test` — 324 passing, including
  `tests/workspace-memory-cache.test.mjs` (cache hit, empty-result cache, write invalidation,
  key isolation).

## Next steps

1. Populate-on-read wiring for `GitCache` (immutable-by-SHA trees/commits) and
   `RepositoryCache`.
2. Replace the `JobBatcher` skeleton with real batch dispatch before wiring `job-engine.ts`.
