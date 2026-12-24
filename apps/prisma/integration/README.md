# Prisma / Mosaico capture integration

This suite exercises the real Prisma capture HTTP client,
Mosaico capture routes, capture repository and SQL migrations.

The default Mosaico revision is pinned to the verified
cross-project integration checkpoint.

## Run

```bash
bash apps/prisma/integration/run-mosaico.sh
```

To test another locally available Mosaico revision:

```bash
MOSAICO_REPO="$HOME/code/mosaico" \
MOSAICO_REF=origin/main \
bash apps/prisma/integration/run-mosaico.sh
```

The runner creates a detached disposable Mosaico worktree.
Dependencies are installed using its frozen lockfile.

## Coverage

- Optional author identity persistence.
- Legacy tweet ID compatibility.
- Subsequent author enrichment.
- Preservation of previously verified author identities.
- Stale lease rejection.
- Cursor and lease consistency.
- Deduplicated delivery outbox insertion.

## Isolation

The suite uses an in-memory SQLite database and a D1 adapter.
It does not use remote D1, real credentials, external Relay
delivery, browser sessions or production services.

HTTP requests are dispatched directly to the real Hono routes.
Authentication is simulated with a temporary fixture token.

This suite does not replace deployed Worker, D1 or live
browser integration tests.

The Mosaico worktree is removed after execution when clean.
Diagnostic logs remain in the reported temporary directory.

## Relay runtime boundary

The Relay contract suite verifies:

- Non-production execution is blocked.
- Consumer activation must be explicit.
- Missing database, binding or authentication fails closed.
- Each dispatch tick is bounded to five jobs.
- Dispatcher failures do not expose sensitive details.

The production environment used in these tests is a synthetic
configuration object. No deployed production service is accessed.
The dispatch function is injected, and external HTTP and database
access are forbidden in the fixture.

These tests validate runtime admission and dispatch boundaries,
not actual delivery, retry timing or circuit transitions.

## Dispatcher and Relay client integration

The dispatcher suite uses the real Mosaico dispatcher and
Relay client with an injected in-memory store and service
binding. It verifies submission, reconciliation, remote
identity validation, lease loss, rate-limit interruption,
circuit admission and overlapping execution protection.

No external HTTP requests are made. Durable failure-state
persistence, retry timing and circuit-state transitions
require separate repository integration tests.

## Durable SQL regression suites

The runner executes the upstream Mosaico Relay repository
and circuit breaker regression suites against the same
pinned fixture revision.

Both suites use isolated in-memory SQLite databases and
extract SQL from the actual Mosaico source files.

Coverage includes:

- Durable retry cooldown and failure persistence.
- Expired and stale lease rejection.
- Remote job identity preservation.
- Terminal uncertain and sent states.
- Exclusive circuit leases.
- Open, half-open and closed circuit transitions.
- Database integrity and outbox deduplication.

The two Python suites execute concurrently after Vitest.
Their individual logs and aggregate counts are preserved.

These tests exercise SQL persistence, not the complete
TypeScript failure-classification-to-persistence path.
They do not contact Cloudflare D1 or external Relay services.

## Capture coordinator source matrix

The coordinator suite exercises the real Prisma coordinator
against simulated capture providers and persistence clients.

The same contract is verified for likes, bookmarks and list
timelines, including filter propagation, optional author
identity, legacy payloads, account fencing, rate limits,
ambiguous persistence and cancellation.

The suite does not navigate X or use authenticated browser
sessions. It does not validate automatic scheduling.

## Automatic capture scheduler regressions

The integration runner includes eight upstream Mosaico
capture suites covering discovery, execution, fencing,
guards, reconciliation, recovery, runtime and scheduling.

These tests execute from the pinned Mosaico fixture
alongside the Prisma coordinator and capture integration
suites.

This does not activate the deployed scheduler or access
authenticated browser sessions.
