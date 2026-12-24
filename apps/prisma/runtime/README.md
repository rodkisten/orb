# Offline automation foundation

Separate disposable container; no manual profile volume, credentials, published ports or CDP listener. Run from browser/ with Docker build -t orb-automation-smoke automation, then docker run --rm --network none --shm-size=1g --cap-drop ALL --cap-add SYS_CHROOT --security-opt no-new-privileges:true --security-opt seccomp=./seccomp_profile.json orb-automation-smoke. The smoke exercises DOM, console and screenshot without external network access. The process-local controller supports one disposable session, serialized operations, bounded console output, accessibility snapshots, click, fill and screenshots. It is not a network service. Public navigation, session leases and MCP exposure remain disabled pending egress policy and authorization.

## Prisma: native X3 smoke

The trusted Prisma status recipe inspects an already open `https://x.com/home` tab through its container-local page-level CDP WebSocket. It never navigates, injects a bundle, opens the closed shadow root, clicks settings, changes viewport or touches account controls. It reports only fixed booleans, viewport geometry, and X3 control counts. A passing result requires account navigation, a populated timeline, the native `#x3-root`, a shadow root, the settings launcher and dialog, and a rendered launcher. It proves native mount, not the installed bundle version or every interactive feature. A missing tab or partial mount is explicitly blocked rather than treated as success.

Run the offline unit tests with `node --test apps/prisma/runtime/x3-live.test.mjs` from the repository root. For live evidence, run the trusted `prisma-status` Host Agent recipe with the Chrome home tab already open. No new CDP port or public endpoint is required.

### Diagnosing a blocked X bootstrap

If authentication or timeline markers are missing, status also reports whether the X React root is empty, login controls exist, a retry or loading indicator exists, or semantic timeline elements exist despite missing test IDs. The one-second passive CDP observation summarizes retained browser logs, new network response categories, failed-resource categories and observed JavaScript exception classes. All returned keys and values come from a fixed vocabulary; raw URLs, text, request IDs, headers, cookies, stack traces and console arguments are never returned or stored. Counters are bounded to 1,000 events. No Runtime evaluation or browser navigation is used.

The classification is evidence, not a causal verdict. A quiet network sample does not prove that initial requests succeeded, and a missing login selector does not prove authentication. If necessary, capture a separately authorized controlled reload before drawing conclusions about bootstrap traffic.

Offline tests: `node --test apps/prisma/runtime/x3-live.test.mjs apps/prisma/runtime/x-bootstrap.test.mjs`.

### Contract Registry v1

The dedicated capture observer maintains a bounded in-memory
registry of normalized X GraphQL request contracts. Contracts
are identified by HTTP method and operation name, with SHA-256
fingerprints over canonical structural metadata.

Repeated observations are deduplicated. Structural changes
produce a new revision, while returning to a retained version
is reported as drift without creating a duplicate version.

Only approved HTTPS origins are accepted. Headers, cookies,
parameter values and response bodies are excluded. The network
operation exposes a detached registry snapshot while capture
is active. Closing capture clears the registry.

Persistence and response schema inference are not part of v1.

### Persistent contracts and schema inference

The SQLite store provides transactional observation writes,
deduplication, bounded retention and recovery across process
restarts. It accepts normalized request metadata only.

The schema engine is currently exercised with synthetic JSON
fixtures. It records structural types, not scalar values.
Inference has bounded depth, field count, array sampling and
node budget. Schema differences are observational evidence,
not proof of an upstream API contract.

These modules are not yet connected to live capture.

### Runtime persistence

The dedicated Prisma service owns a SQLite registry at
`/data/artifacts/prisma/contracts.sqlite`.

Only normalized request metadata is accepted. No response
body inference is enabled. Closing a capture does not
delete persisted observations. Storage failures are exposed
through bounded health counters without raw error messages.

Inside the dedicated container:

- `node /opt/prisma/prisma-client.mjs contracts`
- `node /opt/prisma/prisma-client.mjs contracts 0`
- `node /opt/prisma/prisma-client.mjs status`

Contract pages contain at most ten entries. The existing
private Unix socket remains the only service transport.

### Production persistence isolation

The dedicated service delegates SQLite operations to a Node
Worker Thread. The CDP event loop never executes synchronous
database transactions.

The queue defaults to 512 outstanding operations. Overflow
drops new observations and increments a counter. Storage
timeouts terminate the worker and report failure. A restart
of the service is required after a terminal worker failure.

Durable storage uses an explicit operation and field allowlist.
Unknown metadata is excluded rather than persisted. This
intentionally sacrifices coverage for conservative retention.

Response bodies, authentication headers and cookies are
not captured by this persistence pipeline.

Use the sandboxed validation recipe:

    bash browser/scripts/test-prisma.sh IMAGE

The recipe mirrors the production seccomp and capability
configuration without mounting production profiles or secrets.

## Semantic DOM intelligence

The semantic engine provides a second, independent layer
of read-only structural diagnostics.

Modules:

- selector-registry: versioned, fixed selector vocabulary.
- dom-contract: bounded counts and unavailable markers.
- dom-fingerprint: structural presence signature and SHA-256.
- confidence-engine: conservative evidence classification.
- semantic-engine: batched, read-only CDP inspection.

The fingerprint excludes element counts, node IDs, text,
URLs, cookies, account identifiers and attribute values.

A semantic timeline requires a main landmark, articles,
status links and article groups. Account-related navigation
may indicate probable authentication but never confirms it.

The existing native X3 validation remains authoritative.
Semantic results supplement its evidence without overriding
the existing blocked/passed decision.

A missing marker means it was not observed in this snapshot,
not that the underlying feature was removed.

DOM contracts are currently returned in passive status
responses. They are not automatically persisted.

## Prisma Memory v1

DOM memory stores normalized structural contracts in:

    /data/artifacts/prisma/dom-memory.sqlite

The existing network contract database is unchanged.

Memory uses the existing isolated registry worker.
SQLite writes never execute in the CDP callback thread.

Features:

- Explicit storage schema version.
- Consecutive fingerprint deduplication.
- Historical A-B-A transitions.
- Monotonic snapshot identifiers.
- Bounded retention, independent of timestamp ties.
- Transactional batches of up to 128 observations.
- Paginated history and latest structural diff.
- Corruption reporting without database replacement.
- Fixed-vocabulary metadata only.

Passive status inspection now persists normalized DOM
metadata. It still does not navigate, click, inject code,
start network capture, or confirm authentication.

CLI:

    node prisma-client.mjs status
    node prisma-client.mjs dom-history
    node prisma-client.mjs dom-history 0
    node prisma-client.mjs dom-diff

The database retains at most 256 structural transitions
by default. Observation counts describe retained history,
not lifetime activity.

The transactional batch API is available internally.
Automatic coalescing and worker restart remain future work.

## Storage hygiene

Runtime SQLite databases must never be tracked by Git.

In-memory network registries use in-memory DOM storage.
Persistent registries keep DOM memory beside the network
database in their dedicated storage directory.

Run the repository hygiene gate before publishing:

    bash browser/scripts/check-storage-hygiene.sh

Do not stage generated files using broad directory-level
git add commands. Stage the explicit source file list.

## Registry resilience

The registry worker is supervised with bounded exponential
backoff and a configurable restart budget.

A failed worker is terminated before its replacement opens
the persistent databases. Messages from old generations
are ignored.

In-flight writes are never automatically replayed.
Their outcome may be unknown if a crash occurs between
SQLite commit and acknowledgement.

The uncertainWrites metric counts these observations.
Dropped observations are counted separately.

DOM observations are automatically grouped into batches
of up to 32 observations, with a default 25ms flush window.
Reads flush the DOM buffer before entering the worker FIFO.

A small reserved control lane allows read operations during
write saturation without reordering accepted writes.

The default worker request timeout is 8 seconds, below
the service socket timeout of 10 seconds.

Health metrics include:

- Worker generation and restart count.
- Crash count and last failure category.
- Consecutive failures and exhausted restart budget.
- Queue high-water mark.
- Buffered DOM observations and batch count.
- Dropped and uncertain writes.
- Last and maximum observed request latency.

No private page content or raw browser errors are emitted.

GraphQL writes still use individual transactions.
Automatic replay and exactly-once persistence are not
provided. In-memory storage is lost on worker restart.

## Weighted queue capacity

Pending writes consume capacity according to the number
of observations they contain, not the number of worker
messages.

A batch of 32 observations consumes 32 queue slots until
its acknowledgement arrives.

Health reports pendingMessages separately from pendingWeight.
The control reserve allows up to eight additional read
slots without bypassing FIFO ordering.

Explicit batches that exceed available capacity are
rejected in full and counted as dropped observations.
