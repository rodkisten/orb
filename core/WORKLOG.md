# Orb Core migration worklog

## 2026-11-29 — Phase 1: portable foundations

Source HEAD: [`759988c27968a98d05a31b8a0dcf4e756125652f`](https://github.com/rodkisten/orb/commit/759988c27968a98d05a31b8a0dcf4e756125652f) (main).

| Original (immutable) | Destination | Status |
| --- | --- | --- |
| [redaction.ts](https://github.com/rodkisten/orb/blob/759988c27968a98d05a31b8a0dcf4e756125652f/apps/api/src/mcp/redaction.ts) | [redaction.ts](redaction.ts) | Exact copy; integration pending |
| [merge-policy.ts](https://github.com/rodkisten/orb/blob/759988c27968a98d05a31b8a0dcf4e756125652f/apps/api/src/mcp/merge-policy.ts) | [merge-policy.ts](merge-policy.ts) | Exact copy; integration pending |

Both modules have no runtime imports. Existing Worker files are retained. Shared schemas and environment contracts require separation from repository-read; server transport and telemetry remain adapter concerns.

Validation: source inspected; runtime tests and workspace integration pending. No deployment or endpoint changes in this phase.

For future entries, record the source HEAD and immutable file links before each extraction. The commit containing this entry is available through Git history (avoid self-referential commit hashes).
