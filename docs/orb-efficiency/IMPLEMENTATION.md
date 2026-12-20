# Orb Efficiency Engine — Implementation

## Overview

Foundational module set intended to reduce token consumption, redundant MCP calls, data
transfer, execution time, and human intervention in AI-assisted development sessions.

This change introduces the reusable building blocks and a working GET deduplication path in
the service transport. The MCP handlers are **not** yet consuming these caches — see
[Integration status](#integration-status) for the accurate state.

## Modules (`core/efficiency/`)

| Module                | Purpose                                                                         | Status                       |
| --------------------- | ------------------------------------------------------------------------------- | ---------------------------- |
| `cache.ts`            | Generic TTL cache (`EfficiencyCache`), `LRUCache`, `memoize`                    | available                    |
| `dedup.ts`            | `DedupCache` (TTL + size-bounded) and generic `createDedupMiddleware`           | available, used by transport |
| `trim.ts`             | Response payload trimming (`trimHead`/`trimTail`/`trimSmart`, `estimateTokens`) | available                    |
| `observe.ts`          | Lightweight usage observer (`Observer`)                                         | available                    |
| `index-workspaces.ts` | Workspace index (`WorkspaceIndexer`) with fast lookup                           | available                    |
| `workspace-cache.ts`  | `WorkspaceMemoryCache` layer over the indexer                                   | available                    |
| `repo-cache.ts`       | `RepositoryCache` for repository metadata/state                                 | available                    |
| `git-cache.ts`        | `GitCache` for git operation results                                            | available                    |
| `job-batch.ts`        | `JobBatcher` request batcher (skeleton handler)                                 | available, not wired         |
| `telemetry.ts`        | `Telemetry` collector for token/call metrics                                    | available                    |
| `reply.ts`            | `ReplyOptimizer` compact-reply helpers                                          | available                    |
| `index.ts`            | Barrel export                                                                   | —                            |

## Integrations

**Active**

- **`core/transport/service-http.ts`** — optional GET deduplication. Register a cache with
  `setDedupCache(cache)`; repeated GET requests (undefined body) within the cache TTL are
  served from cache. POST requests are never deduplicated (they may carry side effects), and
  the GET/POST contract (`method`/`body`) is unchanged.
- **`core/contracts.ts`** — `replyCompact` added alongside `reply`.
- **`apps/api/src/mcp/shared.ts`** — `replyCompact` re-exported.

**Not yet wired**

The caches below are available but are deliberately **not** constructed in the MCP handlers
yet. They require a live origin (populate-on-read against D1/GitHub/git) rather than a
return value, and `JobBatcher`'s `processBatch` is still a skeleton that resolves without
executing work. Wiring them prematurely would add dead code or fake job results.

- `WorkspaceMemoryCache` — `workspace-memory.ts`
- `RepositoryCache` — `repository-foundation.ts`
- `GitCache` — `git.ts`
- `JobBatcher` — `job-engine.ts`

## Validation

- `pnpm -r --if-present typecheck` — passes (15 packages).
- `pnpm --filter @orb/api test` — 320 passing.
- `core` tests (incl. `transport/service-http.test.mjs`) — 6 passing, covering the
  preserved POST transport contract.

## Next steps

1. Populate-on-read wiring for `GitCache` / `RepositoryCache` / `WorkspaceMemoryCache`.
2. Replace the `JobBatcher` skeleton with real batch dispatch before wiring it into
   `job-engine.ts`.
