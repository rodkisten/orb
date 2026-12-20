# Orb Efficiency Engine — Implementation

## Overview
Reduces token consumption, redundant MCP calls, data transfer, execution time, and human
intervention in AI-assisted development sessions.

## Modules (`core/efficiency/`)

| Module | Purpose |
|---|---|
| `cache.ts` | Generic TTL cache with LRU eviction |
| `dedup.ts` | In-flight request deduplication |
| `trim.ts` | Response payload trimming |
| `observe.ts` | Lightweight usage observer |
| `index-workspaces.ts` | Workspace index with fast lookup |
| `workspace-cache.ts` | Workspace memory cache layer |
| `repo-cache.ts` | Repository metadata cache |
| `git-cache.ts` | Git ref/status cache |
| `job-batch.ts` | Job request batcher |
| `telemetry.ts` | Token/call telemetry collector |
| `reply.ts` | Compact reply helpers |
| `index.ts` | Barrel export |

## Integrations

- **`core/transport/service-http.ts`** — GET dedup middleware via `setDedupCache`
- **`core/contracts.ts`** — `replyCompact` added
- **`apps/api/src/mcp/shared.ts`** — `replyCompact` exported
- **`apps/api/src/mcp/workspace-memory.ts`** — `WorkspaceMemoryCache` wired
- **`apps/api/src/mcp/repository-foundation.ts`** — `RepositoryCache` wired
- **`apps/api/src/mcp/git.ts`** — `GitCache` wired
- **`apps/api/src/mcp/job-engine.ts`** — `JobBatcher` wired
