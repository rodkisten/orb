# 🪐 Orb Quality Gate · candidate commit enforcement

The `.orb.yml` v1 contract selects allowlisted pre-commit checks for the candidate Git tree. Configured commits are prepared without publication until isolated Runner proofs are verified for the same immutable SHA.

## Example

```yaml
version: 1
extends: orb:typescript/pnpm
hooks:
  pre-commit:
    checks:
      test:
        task: test
        when:
          files: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.mjs']
```

Supported presets: `orb:typescript/pnpm`, `orb:typescript/npm`, `orb:rust/cargo`. Only the existing, fixed runner task identifiers are accepted, never shell commands. Checks can be overridden by name. Matching uses repository-relative glob patterns. An edit to `.orb.yml` selects **all** checks. Unmatched checks are reported as skipped. Parsing and schema errors fail closed.

The TS preset selects typecheck and unit tests, including dependency lockfile changes. Whole-tree Prettier task identifiers are rejected in pre-commit policies; it intentionally **does not** invoke the current whole-repository Prettier task. Automatic diff-only formatting is enabled by default for TypeScript presets. The Runner resolves installed workspace tools, including Oxfmt, Biome, Prettier, Oxlint and ESLint. Set `hooks.pre-commit.formatter: off` to disable it, or `auto` to opt in for custom policies. `prettier-diff` remains a backward-compatible legacy selector with automatic tool resolution. Rust presets reject Node formatter opt-in and retain their native format check.

## Implementation requirements and remaining deployment conditions

1. Build the candidate tree with the existing GitHub tree API and create an **unpublished immutable commit SHA**.
2. Load `.orb.yml` from that candidate tree, including newly added/edited configuration. Resolve the plan against the candidate diff.
3. Submit every selected task to the isolated runner **for that exact commit SHA**. Record job IDs and their SHA in a persistent operation journal.
4. Provide an explicit resume/finalize operation. It must read back each job's `repository`, `sha`, `task`, `state`, and terminal `result.status`, require successful outcomes, and reject unavailable, incomplete, timed-out, or mismatched proofs.
5. Refuse publication if the branch advanced; for a verified bot-only advance with non-overlapping changes, **recreate candidate SHA and re-run the gate**. Never reuse an old passing result for a different tree.
6. Preserve existing coauthor attribution, non-force pushes, branch protection, and journal recovery semantics.

The `quality-gate.ts` helper is pure: it never executes commands, loads credentials, runs Docker, or modifies branches. Production activation must be an explicit subsequent change backed by end-to-end tests.

## Two-phase commit

On a repository with `.orb.yml`, pass a stable `operationId` to `github_commit_batch`. Orb creates an immutable commit object without advancing the branch, loads the candidate tree's `.orb.yml`, schedules allowlisted Runner tasks, and stores their IDs against the exact commit SHA in D1. The first call returns `ORB_QUALITY_GATE_PENDING` when checks are not yet complete.

After checks finish, call `github_commit_batch` again with the **same payload and operationId**. `resumePrepared: true` remains supported but is no longer required for identical journaled retries. Orb verifies each job ID, repository, SHA, task, terminal state, result status and zero exit code. Only valid successful proofs allow publication.

Failed, timed-out, incomplete or unavailable Runner results block publication. An advancing branch invalidates the proof; retry with a new operation and rerun checks. `[skip ci]` does not bypass the gate. Repositories without `.orb.yml` continue the existing commit behavior.

### Policy protection

Existing `.orb.yml` content cannot be changed or removed through the batch tool. Policy administration must use a separately reviewed GitHub change. Direct revert publication is blocked for configured repositories; use a validated batch instead. These restrictions protect Orb's batch and revert paths, not external GitHub writers.

### Deployment conditions

- Apply `apps/api/migrations/0006_commit_quality_gate.sql` before enabling any repository with `.orb.yml`.
- Verify the Runner can fetch **unpublished Git commit objects** by SHA; a missing candidate object must fail closed, never silently pass.
- Diff-only formatting now runs as a separate isolated pre-check on supported file changes. Generated dependency lockfiles and the root `.orb.yml` policy are excluded from autofix, but still trigger configured quality checks. It uses the pinned Rod scoped-formatting algorithm, stages its trusted script during Runner image preparation, and returns a bounded JSON payload. Orb creates a second unpublished candidate from approved fixes, then starts typecheck and unit tests against the new SHA. This still needs real Runner smoke testing and deployment before production activation.

### Resume example

First call: `github_commit_batch({ operationId: 'stable-id', ...payload })`.
Final call after successful jobs: `github_commit_batch({ operationId: 'stable-id', resumePrepared: true, ...payload })`.

## Oxc and Code Standards

Supported scoped formatter policies:

- `auto`: detect configured workspace tools.
- `oxfmt-diff`: require Oxfmt.
- `prettier-only-diff`: require Prettier.
- `prettier-diff`: legacy automatic detection.
- `off`: disable automatic formatting.

Optional quality check tasks:

- `oxfmt-check`: repository formatting.
- `oxlint`: static lint.
- `oxlint-type-aware`: semantic lint.
- `oxlint-type-check`: compiler diagnostics.
- `code-standards`: full architecture checks.

Tools resolve from installed dependencies.
Explicit formatters fail closed when unavailable.
Code Standards preserves existing baselines.
