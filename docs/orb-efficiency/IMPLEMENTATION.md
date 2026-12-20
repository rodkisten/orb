# Orb Efficiency Engine — Implementation

## Overview

Reusable building blocks intended to reduce token consumption, redundant MCP calls, data
transfer, execution time, and human intervention in AI-assisted development sessions.

This change ships the modules plus the integrations listed under [Integrations](#integrations)
(GET dedup, workspace-resume cache, immutable Git-object caching, repository-metadata caching
on read-only tools and structural reply compaction). The remaining modules are available but
intentionally not yet wired — see [Available, not yet wired](#integrations).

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
- **`apps/api/src/mcp/cached-git-api.ts`** (`cachedGitApi`, `cachedGitRequest`) — wrap a Git
  API/request function and serve repeated GETs of content-addressed objects
  (`/git/commits/:sha`, `/git/trees/:sha`, `/git/blobs/:sha`) from `GitCache`. Two adapters
  cover both call shapes: `(path, method?, body?)` in `git.ts` and `(path, body?, method?)`
  in `repository-foundation.ts`. Immutable by SHA, so it can never go stale; only reads are
  cached — refs, compare, pulls and every write always hit the origin.
  - `git.ts`: quality/format gates and revert planning share one `GitCache`.
  - `repository-foundation.ts`: the file-list and content-search tools share one `GitCache`.
  - `file-path-index.ts`: caches the recursive tree; the mutable `/commits/:ref` lookup is
    never cached.
- **`apps/api/src/mcp/repository-foundation.ts`** — the read-only tools `github_resume_change`
  and `github_repository_snapshot` cache `GET /` repository metadata for 2s via
  `readRepoMeta`. Write paths (`github_prepare_change`, `github_publish_change`) always read
  metadata fresh so the `archived` / `default_branch` guards stay authoritative; a test proves
  a repository archived mid-flight still blocks `prepare_change`.
- **`core/contracts.ts`** — `replyCompact(value, isError?, maxTokens?)` structurally compacts
  large payloads (via `compactValue` in `trim.ts`) while keeping valid JSON: oversized arrays
  gain a trailing `__truncated` entry and long strings are clipped with a marker, so data loss
  is explicit. Small responses are untouched.
- **`apps/api/src/mcp/repository-foundation.ts`** — `github_files_read_batch` uses
  `replyCompact`, so a batch of large files can no longer dominate the model's context.
- **`apps/api/src/mcp/shared.ts`** — `replyCompact` re-exported.

**Available, not yet wired**

- `trim.ts` text helpers (`trimHead`/`trimTail`/`trimSmart`) — operate on raw text and would
  corrupt JSON; the structural `compactValue` is used instead. Not safe to apply to paginated
  output such as `job_watch`, which relies on byte-exact ranges.
- `GitCache`-style caching for `RepositoryCache` — its `LRUCache` metadata store has no TTL;
  the bounded metadata cache uses `EfficiencyCache` instead.
- `JobBatcher` — jobs are asynchronous remote submissions (`POST /jobs` + `job_wait` polling),
  not in-process work. Batching would break per-job idempotency keys and the "never repeat an
  unconfirmed Host submission" contract, so it is deliberately left unwired.
- `observe.ts` / `telemetry.ts` / `reply.ts` / `index-workspaces.ts` / `workspace-cache.ts` —
  building blocks with no call site yet.

## Remaining follow-ups

1. Wire `observe.ts`/`telemetry.ts` if token/call metrics are wanted (needs a sink decision).
2. `quality-gate-runtime.ts` still re-derives the `.orb.yml` policy per `readCandidateConfig`
   call (commit → tree → blob). The Git objects are already served from the shared `GitCache`
   in `git.ts`, so only the composition is repeated; memoizing by `(repository, sha)` is only
   worthwhile if the gates are ever called outside the commit flow.

## Validation

- `pnpm -r --if-present typecheck` — passes (15 packages).
- `pnpm --filter @orb/core test` — 23 passing, including `efficiency/efficiency.test.mjs`
  (every module) and `transport/service-http.test.mjs` (POST contract + GET dedup).
- `pnpm --filter @orb/api test` — 337 passing, including
  `tests/workspace-memory-cache.test.mjs` (cache hit, empty-result cache, write invalidation,
  key isolation), `tests/cached-git-api.test.mjs` (immutable reads cached for both call
  shapes; mutable lookups, writes and POSTs pass through) and `tests/file-path-index.test.mjs`
  (tree fetched once across calls; mutable ref re-read) and
  `tests/repository-meta-cache.test.mjs` (read-only metadata cached, write paths re-read,
  archived-mid-flight still blocks) and `tests/reply-compact.test.mjs` (large batch compacted
  to budget with valid JSON; small responses unchanged).
