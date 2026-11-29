# File Intelligence REST and MCP

Scope: File Intelligence only. No migration of unrelated Orb tools.

All seven public POST routes under /v1/files/ are implemented in source: context, history, impact, dependencies, dependents, tests, related. Matching MCP names are github_file_<operation>. Public routes require verified Cloudflare Access identity and repository allowlist. Input: repository, path, optional ref, page (default 1), limit (default 3, max 5), depth (default 3, max 5).

The shared context service resolves an immutable SHA, reads GitHub history and requests the authenticated Runner static index at that SHA. Runner credentials remain server-side. Internal Runner POST /v1/files/context accepts repository, sha, path, depth.

Unavailable static sections return null in projection queries; empty arrays indicate no matches in the indexed scope only. Related returns separate categories, not a claim of verified causality. Historical co-changes are inferred. PR results include associated commit SHAs; issues include closing-reference provenance (commit SHA or PR number and matched text). References are same-repository only, bounded to five issue lookups; they do not prove the issue was closed. All static projections remain incomplete by design until full indexing coverage is verified.

Rename traversal follows previous_filename at the rename commit's first parent, up to three hops and fifteen processed commit/path pairs. Older-name queries are bounded to one page each; warnings indicate truncation, merge ambiguity or unavailable parents. Main-path pagination remains independent.

Related queries also return rankedFiles: direct graph evidence scores 100, decreasing seven points per additional hop (floor 70); co-change scores 35 + five per distinct commit (cap 65); filename convention scores 40. Scores are relevance heuristics, not probabilities. Evidence remains separate and historical co-change never establishes a confirmed dependency.

Runner caches the compiled dependency graph per repository and immutable SHA, not source text. Existing bounded LRU, TTL and in-flight deduplication apply. Static analysis exposes indexBuildMs and graphQueryMs; cached build time describes the original build, not current latency.

Runner provisioning copies the shared file-intelligence package and the trusted workspace TypeScript 5.9.3 installation into /opt/orb. Install the Orb workspace dependencies with the frozen lockfile before invoking the root installer; do not install dependencies from indexed repositories. Source-only checkout bypasses build lockfile requirements while retaining SHA verification and allowlist checks.

Smoke test: export CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET securely, then run `node deploy/runner/smoke-file-intelligence.mjs rodkisten/orb apps/api/src/index.ts main`. The script pins the first successful revision, checks all seven REST operations and fails if static analysis is unavailable. It prints timings and cache status without credentials.

Deployment prerequisites: trusted TypeScript installation on Runner, updated Runner release, CI and end-to-end verification. Dependencies, dependents and tests resolve the revision directly without history queries. Context, impact and related retain history. Context and projection responses expose revisionAndHistoryMs, indexMs and totalMs; projections expose runner source-cache hit (null when unavailable).
