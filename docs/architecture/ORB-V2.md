# ORB Architecture V2

> Simplify the monorepo before introducing dependency-aware task orchestration.

## Status

Proposed. Implementation tracked in a dedicated draft PR.

Audited revision: `398e9965418bbee9ff06ce1a32bfbd3ed95b9574`

## Objectives

- Normalize application and package boundaries.
- Eliminate hidden workspace dependencies.
- Preserve public APIs and runtime contracts.
- Introduce Turborepo task orchestration.
- Reuse dependencies and validation results.
- Reduce redundant work across worktrees.

## Architecture baseline

| Metric                   | Value |
| ------------------------ | ----: |
| workspaces               |    15 |
| trackedFiles             |  1271 |
| contracts                |    91 |
| migrationCandidates      |     8 |
| pathReferences           |   290 |
| crossPackageImports      |    83 |
| undeclaredImports        |     0 |
| declaredDependencyCycles |     0 |
| skippedFiles             |     0 |

## Workspace inventory

| Directory                | Package                    | Scripts                                    | Internal dependencies                        |
| ------------------------ | -------------------------- | ------------------------------------------ | -------------------------------------------- |
| `apps/api`               | `@orb/api`                 | dev, build, check, typecheck, deploy, test | @orb/workflow-core                           |
| `apps/flow`              | `@orb/flow`                | build, typecheck, start, test              | None                                         |
| `apps/media`             | `@orb/media`               | media:typecheck, media:test                | None                                         |
| `apps/media-api`         | `@orb/media-api`           | typecheck, test, deploy                    | None                                         |
| `apps/media-gateway`     | `@orb/media-gateway`       | typecheck, test, deploy                    | None                                         |
| `apps/media-video`       | `@orb/media-video`         | build, test, typecheck                     | None                                         |
| `apps/web`               | `@orb/web`                 | dev, build, typecheck                      | @orb/workflow-core, @rodkisten/error-catcher |
| `core`                   | `@orb/core`                | typecheck, test                            | None                                         |
| `mcp`                    | `@orb/mcp`                 | typecheck                                  | @orb/core                                    |
| `packages/error-catcher` | `@rodkisten/error-catcher` | typecheck, test                            | None                                         |
| `packages/host-agent`    | `@orb/host-agent`          | test, test:terminal-provision              | None                                         |
| `packages/runner-core`   | `@orb/runner-core`         | test                                       | None                                         |
| `packages/sdk`           | `@orb/sdk`                 | generate, typecheck, build                 | None                                         |
| `packages/workflow-core` | `@orb/workflow-core`       | None                                       | None                                         |
| `vps`                    | `@orb/vps`                 | typecheck, start, test                     | @orb/core                                    |

## Proposed topology

```text
orb/
  apps/
    api/
    flow/
    web/
    mcp/
    vps/
    host-agent/
    media-api/
    media-gateway/
    media-video/
  packages/
    core/
    contracts/
    runner-core/
    file-intelligence/
    workflow-core/
    sdk/
    error-catcher/
  deploy/
  tooling/
  vendor/
```

The topology is provisional until all runtime and deployment boundaries are verified.

Independent Rust, Python, browser and other toolchains must be preserved until audited.

## Migration candidates

| Current               | Proposed             |
| --------------------- | -------------------- |
| `core`                | `packages/core`      |
| `mcp`                 | `apps/mcp`           |
| `vps`                 | `apps/vps`           |
| `packages/host-agent` | `apps/host-agent`    |
| `apps/media-api`      | `apps/media-api`     |
| `apps/media-gateway`  | `apps/media-gateway` |
| `apps/media-video`    | `apps/media-video`   |
| `scripts`             | `tooling/scripts`    |

## Hidden dependency edges

| Consumer           | Provider           | Relative imports |
| ------------------ | ------------------ | ---------------: |
| `@orb/api`         | `@orb/core`        |               50 |
| `@orb/vps`         | `@orb/core`        |                8 |
| `<root>`           | `@orb/runner-core` |                7 |
| `@orb/mcp`         | `@orb/core`        |                5 |
| `@orb/host-agent`  | `<root>`           |                3 |
| `@orb/api`         | `@orb/mcp`         |                2 |
| `@orb/runner-core` | `<root>`           |                2 |
| `@orb/vps`         | `@orb/runner-core` |                2 |
| `@orb/api`         | `@orb/host-agent`  |                1 |
| `@orb/api`         | `<root>`           |                1 |
| `@orb/core`        | `@orb/runner-core` |                1 |
| `<root>`           | `@orb/host-agent`  |                1 |

## Architecture rules

- Applications consume shared packages.
- Shared packages do not depend on applications.
- Workspace dependencies are explicitly declared.
- Cross-package imports use public exports.
- Existing public package names remain stable.
- Deployment contracts remain compatible.
- Existing validation gates are preserved.

## Task orchestration

| Layer        | Responsibility                                |
| ------------ | --------------------------------------------- |
| pnpm         | Dependency installation and virtual store     |
| Turborepo    | Task graph, scheduling and caching            |
| TypeScript   | Type checking and incremental compilation     |
| Test runners | Behavioral validation                         |
| Orb          | Execution isolation, policy and observability |

## Validation profiles

- FAST: directly affected development tasks.
- AFFECTED: impacted packages and transitive consumers.
- RELEASE: complete existing release gates.

## Historical performance baseline

| Operation                      | Duration |
| ------------------------------ | -------: |
| Root typecheck                 | 20.016 s |
| Host Agent regression          |  3.577 s |
| Shared dependency warm install |  0.611 s |

These measurements are historical observations, not controlled comparative benchmarks.

## Acceptance criteria

- [ ] Workspace boundaries verified.
- [ ] Hidden dependencies declared.
- [ ] Shared contracts extracted where necessary.
- [ ] Cross-package imports migrated.
- [ ] Application topology normalized.
- [ ] File Intelligence workspace registered.
- [ ] Package-level scripts standardized.
- [ ] Frozen lockfile installation passes.
- [ ] Formatting and lint pass.
- [ ] Full typecheck passes.
- [ ] Existing test suites pass.
- [ ] Existing builds pass.
- [ ] Turborepo task graph verified.
- [ ] Cache invalidation verified.
- [ ] Cross-worktree cache reuse demonstrated.
- [ ] Deployment compatibility verified.
- [ ] Rollback procedure verified.

## Rollback

Keep the production checkout on main during development. Do not deploy the draft branch.

Before merging, verify that the previous release can be restored with compatible runtime state.

## Audit limitations

The initial audit is textual, not AST-based. Dynamic imports, aliases, generated files and runtime path construction require additional review.

## Dependency installation compatibility

The initial global virtual store pilot passed Host Agent
tests, but the complete Web typecheck failed while resolving
React types from the source-distributed Workflow Studio
package.

The Architecture V2 development worktree therefore uses
the conventional local virtual store while retaining pnpm's
shared content-addressable package store.

Global virtual store activation requires full application
compatibility, including typecheck, tests and builds.

No compiler safety checks are disabled to accommodate
dependency installation optimizations.


## Active development exclusions

Prisma is excluded from the Architecture V2 migration
while active feature development continues.

- Do not relocate Prisma-specific source files.
- Do not rewrite Prisma-specific imports or contracts.
- Do not refactor Smart Capture, Network Inspector,
  or Prisma Session Transport.
- Preserve compatibility with existing Core paths.
- Continue running relevant regression tests.
- Review shared infrastructure changes for indirect
  impact on Prisma before merging this pull request.

The exclusion remains in effect until explicitly lifted.

## Source dependency graph

Dependency Cruiser analyzes source modules rather than
generated federation bundles.

- Source modules: 724
- Dependency edges: 1860
- Blocking findings: 0
- Deferred Prisma boundaries: 2

Generated `dist-module` output is excluded from source
architecture analysis without disabling cycle detection.

The existing Prisma boundaries remain explicitly reported
and deferred until active Prisma development is complete.

Web typecheck, Web build, Federation build and Host Agent
security regression passed before this graph validation.

The official lint gate remains pending.

## Turborepo foundation

Turborepo orchestrates workspace tasks using declared
package dependencies and explicit task relationships.

Legacy root commands remain available to preserve
coverage of non-workspace tests and deployment contracts.

Task caching is initially disabled until runtime inputs,
environment dependencies and generated outputs have been
audited.

Affected execution is available for inspection but is not
yet a replacement for release validation.

Prisma source files remain outside the migration scope.


### Media workspace relocation validation

- Media API, Gateway and Video use flat application paths.
- Workspace package names and deployment contracts are preserved.
- Integration fixtures resolve the relocated Gateway entrypoint.
- Literal filesystem references are validated after relocation.
- Media integration tests retain their original assertions.
- Cross-workspace filesystem inputs require explicit cache contracts.
- Test caching remains disabled pending the input audit.
- Prisma source paths remain unchanged.
