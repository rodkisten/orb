# 🪐 Orb Quality Gate · configuration contract (phase 1)

This module introduces the validated `.orb.yml` contract for **pre-commit checks**, scoped to the **candidate Git tree**. It does not yet intercept publication. Do **not** claim that commits are automatically blocked until the candidate-SHA runner proof and publication integration are deployed.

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
          files: ["**/*.ts", "**/*.tsx", "**/*.js", "**/*.mjs"]
```

Supported presets: `orb:typescript/pnpm`, `orb:typescript/npm`, `orb:rust/cargo`. Only the existing, fixed runner task identifiers are accepted, never shell commands. Checks can be overridden by name. Matching uses repository-relative glob patterns. An edit to `.orb.yml` selects **all** checks. Unmatched checks are reported as skipped. Parsing and schema errors fail closed.

The TS preset selects typecheck and unit tests; it intentionally **does not** invoke the current whole-repository Prettier task. Diff-only formatting and autofix must be added separately before formatting becomes an automatic pre-commit default.

## Required integration before enforcement

1. Build the candidate tree with the existing GitHub tree API and create an **unpublished immutable commit SHA**.
2. Load `.orb.yml` from that candidate tree, including newly added/edited configuration. Resolve the plan against the candidate diff.
3. Submit every selected task to the isolated runner **for that exact commit SHA**. Record job IDs and their SHA in a persistent operation journal.
4. Provide an explicit resume/finalize operation. It must read back each job's `repository`, `sha`, `task`, `state`, and terminal `result.status`, require successful outcomes, and reject unavailable, incomplete, timed-out, or mismatched proofs.
5. Refuse publication if the branch advanced; for a verified bot-only advance with non-overlapping changes, **recreate candidate SHA and re-run the gate**. Never reuse an old passing result for a different tree.
6. Preserve existing coauthor attribution, non-force pushes, branch protection, and journal recovery semantics.

The `quality-gate.ts` helper is pure: it never executes commands, loads credentials, runs Docker, or modifies branches. Production activation must be an explicit subsequent change backed by end-to-end tests.
