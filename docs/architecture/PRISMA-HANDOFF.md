# Prisma Architecture V2 Handoff

## Repository

- Repository: rodkisten/orb
- Branch: refactor/orb-architecture-v2
- Pull request: 71
- Application: @orb/prisma
- Application root: apps/prisma
- Runtime root: apps/prisma/runtime

## Canonical transport

Package: @orb/contracts

Canonical implementation:

    packages/contracts/src/prisma/session-client.mjs
    packages/contracts/src/prisma/session-protocol.mjs
    packages/contracts/src/prisma/session-host-bridge.mjs

Distribution copies:

    apps/prisma/runtime/
    packages/host-agent/src/prisma-transport/

Edit canonical transport modules only.

Synchronize distributions:

    bash deploy/prisma/sync-transport.sh --write

Verify distributions:

    bash deploy/prisma/sync-transport.sh --check

The Host Agent distribution path remains transitional.
Coordinate any subsequent relocation with the architecture agent.

## Integrated functional checkpoint

Original architecture base:

    398e9965418bbee9ff06ce1a32bfbd3ed95b9574

Prisma functional checkpoint:

    7308ef9dfb735e214ee611cf172a187fa06d6d6b

The consolidated functional patch was integrated.

Do not reapply checkpoint.patch, pending.patch or
prisma-functional.patch on top of this architecture checkpoint.

## Functional responsibilities

Preserve existing contracts for:

- Author Identity and evidence reconciliation
- GraphQL response observation
- Bounded caches and safe DOM serialization
- Smart Capture and Network Inspector
- Session Transport and Session Lease
- Browser Bridge and CDP integration
- Query Registry and contract drift
- Durable queues and retry/backoff
- Rate limiting and authenticated endpoints
- Mosaico and X3 integration
- Existing MCP operations and event schemas

Preserve optional authorId and legacy tweetId compatibility.

Do not assume migration 0015 has been applied in production.

## Validation

    pnpm --filter @orb/prisma test
    pnpm --filter @orb/contracts test
    pnpm --filter @orb/host-agent test
    pnpm --filter @orb/api typecheck
    pnpm --filter @orb/api test
    pnpm typecheck
    bash deploy/prisma/sync-transport.sh --check

Recorded functional evidence:

- Prisma: 430 passing tests
- Host Agent: 266 passing tests
- Transport regression: 42 passing tests
- Standalone packaging: passing
- Global typecheck: passing
- API build: passing
- Legacy root tests: passing
- Relocation-aware Oxlint differential: zero introduced candidates
- Original baseline preserved

Absolute lint still contains existing technical debt.

## Coordination

The architecture checkpoint is not a production release.

Do not merge into main, deploy production services,
activate migrations, reset shared branches or force push.

Do not modify the protected original Prisma checkpoint
or its functional worktree.

Use a separate feature branch and worktree derived from
the published architecture checkpoint.

Coordinate integration before merging any feature branch
back into refactor/orb-architecture-v2.

Do not move apps/prisma or packages/contracts independently.

The architecture agent retains ownership of the remaining
Core, Host Agent and Tooling relocations.

Avoid editing those transitional directories without
coordination.

## Runtime packaging

The Prisma Docker build context is apps/prisma/runtime.

Keep the runtime package.json and its Docker dependencies.

The workspace application declares Playwright 1.58.2.

Standalone Host Agent packaging must continue to resolve
transport modules without workspace node_modules.

Transport distribution integrity is checked by the
Prisma Transport Integrity GitHub Actions workflow.


## Host Agent relocation update

The Architecture V2 integration branch relocates the Host Agent to `apps/host-agent`. The distribution path becomes `apps/host-agent/src/prisma-transport`. The original Prisma handoff checkpoint retains the previous path until integration.
