# 🪐 File Intelligence

## Contract

Input: repository, path, ref (default branch), depth (default 1, maximum 5), include filters and pagination. Resolve ref to an immutable SHA before analysis. Return typed relationships, evidence, source links, completeness and warnings. Never present inferred links as confirmed.

## Architecture

- Shared relationship engine in `packages/file-intelligence`.
- GitHub adapter: file history, commit-associated PRs, linked issues, rename evidence and co-change statistics.
- Runner adapter: read-only Git history and language-aware dependency analysis; never execute repository code to index it.
- TypeScript Compiler API for aliases and symbol resolution; Tree-sitter adapters for additional languages.
- Cache by repository, SHA, analyzer version and query options; isolate by authorization scope.
- API and MCP: `github_file_context`, `github_file_dependencies`, `github_file_history`, `github_file_tests`, `github_file_impact`, `github_file_related`.
- Web: `/file-intelligence`, workspace selector, URL-owned filters, graph and compact evidence list using shadcn/ui.

## Evidence

Direct imports, reverse imports, resolved test references, commits touching the file and explicit PR/issue links are confirmed when verified. Filename conventions, co-change and text references are inferred. Ranking is ordinal relevance, not probability. Preserve multiple evidence sources per target. Bound traversal, detect cycles, paginate and report missing permissions or truncated results.

## Delivery

- [x] Architecture and pure relationship ranking foundation.
- [x] Initial GitHub history MCP with bounded pagination, co-changes and rename evidence.
- [x] Dependency graph traversal and test discovery foundation (parser-provided references).
- [x] Injectable TypeScript AST extraction and source-to-context analysis.
- [x] TypeScript module resolution using supplied virtual files and nearest tsconfig (including local extends).
- [ ] Runner integration, repository indexing, cache and recursive rename history.
- [ ] API, MCP schemas and authorization checks.
- [ ] Web explorer and Smart Commit integration.
- [ ] Integration validation against real repositories.
