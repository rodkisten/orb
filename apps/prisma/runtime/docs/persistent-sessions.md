# Prisma Persistent Sessions

## Architecture

Orb MCP calls the authenticated Host Agent HTTP service.
The Host Agent forwards allowlisted session operations
through the private Unix socket.

Default socket:

    /tmp/orbrowser/prisma/sessions.sock

The Unix socket must never be exposed publicly.

## Session lifecycle

1. Call prisma_session_create.
2. Save the returned session ID.
3. Navigate using prisma_session_run.
4. Capture prisma_session_snapshot.
5. Use the returned ref and token for click or fill.
6. Capture another snapshot after mutations.
7. Close the session or release it for manual takeover.

## Tool inventory

- prisma_session_health
- prisma_session_create
- prisma_session_list
- prisma_session_status
- prisma_session_run
- prisma_session_snapshot
- prisma_session_history
- prisma_session_diff
- prisma_session_close
- prisma_session_takeover

## GraphQL network inspector

The network inspector is passive: it subscribes to page-level CDP network
events and never issues GraphQL requests of its own.

1. Discover live Chrome target IDs with `prisma_tabs`.
2. Start `prisma_network_start` with that `tabId`, an optional list of
   operation names, and a bounded capture TTL (1–900 seconds).
3. Use `prisma_network_status` and `prisma_network_list` to inspect results.
4. Stop with `prisma_network_stop` before reading large entries with
   `prisma_network_get` to avoid changes in the live entry indexes.
5. Clear the stopped capture with `prisma_network_clear`.

Only GET and POST GraphQL executions are recorded. CORS OPTIONS requests
are ignored. The result contains operation name, persisted query ID,
HTTP method and a query-free endpoint for known GraphQL routes, plus
sanitized variables, features and field toggles. Response entries contain
HTTP status, allowlisted numeric rate-limit headers, a bounded schema and
a sanitized body when the JSON response is available. The inspector does
not return authorization headers, cookies, raw string values or URL
query parameters. Unknown endpoint prefixes are not exposed.

Response bodies are fetched after `Network.loadingFinished`; unavailable
or oversized bodies retain an explanatory `bodyState`. A list result may
omit a large body due to its transport limit. Fetch that entry by index
using bounded chunks (`offset`, `limit`, `nextOffset`), concatenate
the chunks and parse the resulting JSON. Captures are temporary in memory.

### Durable contract catalog

The session sidecar uses the existing asynchronous Contract Registry and
SQLite store with its own file under the persistent mount:
`/run/prisma/network-registry/contracts.sqlite`. The previous standalone
ORBrowser registry remains separate; no database is copied or overwritten.

The inspector publishes one structural observation per completed, failed or
stopped request. The worker serializes writes with bounded backpressure.
The durable policy accepts only allowlisted X operations and canonical
request-field keys. It never persists captured payloads, cookies,
authorization, scalar values or arbitrary dynamic response field names.
Successful JSON responses additionally contribute a coarse response schema:
known structural keys, type tags, bounded depth and array variants.
A missing or failed body records request metadata only.

The existing SHA-256 fingerprint distinguishes request/response structure and
query-ID changes. Identical contracts increment observations; distinct
fingerprints create retained versions. Retention is 256 operation/method
pairs and eight versions per pair. Existing metadata-only fingerprints
remain compatible. Capture clear and sidecar restart leave durable records
intact. A small control lane permits bounded catalog reads even under load.

Use `prisma_contract_registry_summary` for counts and
`prisma_contract_registry_page` for ten entries per page. Health exposes
the summary and worker counters; transient write failures or dropped
observations are visible rather than retried silently. Catalog storage
health is checked during sidecar deployment.

### Contract drift and comparison

Each operation/method pair records a monotonic transition ID when the
observed fingerprint changes; repeated identical observations only increment
the existing version. Returning to a still-retained fingerprint is marked
as a revisit. The first observation per operation after migration becomes a
baseline; old version rows are retained but no history is fabricated.
Transitions and observations share one SQLite transaction. History is bounded
to 32 events per operation (and pruned with the operation); comparison
summaries survive individual version eviction until their history is pruned.

Read ten newest transitions with `prisma_contract_registry_history`
(operation, method, index), or compare retained SHA-256 fingerprints using
`prisma_contract_registry_diff` (operation, method, from, to). A missing
version returns `not-retained` rather than inventing a difference.
Request differences include query ID, endpoint and added/removed variable,
feature and field-toggle names. Response differences report bounded sampled
schema paths and type/coverage/array-variant changes. Availability changes
by themselves are not counted as contract drift. Observed schema differences
are evidence, not proof of breaking API changes. No raw response is retained.

Health includes retained transition and change counts. The API REST follow-up
remains queued behind earlier Prisma tasks.

The sidecar health payload reports `networkInspector` and
`networkCaptures`. An active capture or session prevents sidecar replacement.
The release helper builds both the sessions and tab-discovery images,
checks the new service and restores the previous sidecar if activation
fails. It does not restart the shared Chrome instance.

## Snapshot consistency

Semantic references are bound to an in-memory snapshot
token. Structural versions may be deduplicated, but
each new snapshot receives a new action token.

A stale reference requires a fresh snapshot.

## Persistence

Structural snapshot history is retained in SQLite.
Element names, form values, tokens and browser
credentials are not part of persisted session structures.

Browser ownership does not survive daemon restarts.

## Errors

- INVALID_REQUEST: malformed or unsupported operation.
- STALE_REFERENCE: capture a new snapshot.
- SERVICE_BUSY: bounded execution capacity reached.
- SERVICE_UNAVAILABLE: session service unavailable.
- OPERATION_FAILED: browser operation failed.
- TIMEOUT: request deadline exceeded.

Do not automatically retry mutations after ambiguous
transport failures. Their outcome may be uncertain.

## HTTP transport

The Host Agent mounts POST /prisma/sessions through
its existing Prisma request handler.

Request envelope:

    {
      "operation": "session.create",
      "params": {}
    }

Successful response:

    {
      "ok": true,
      "result": {}
    }

The endpoint uses the existing Host Agent
authentication boundary. No additional public
listener is introduced.

The request body is limited to 32 KiB and has a
10-second body deadline. Unix requests have a
separate 30-second deadline.

The socket path can be configured with
ORB_PRISMA_SESSION_SOCKET.

The MCP remote interface does not accept arbitrary
CSS selectors or JavaScript evaluation.

## Integration status

The MCP tools and Host Agent HTTP route are
registered in source code.

Production activation requires:

- A running Prisma session service.
- A private socket reachable by the Host Agent.
- Shared Chrome runtime integration.
- Verification of the deployed authentication boundary.
- A production smoke test through the MCP endpoint.

A source-code commit does not activate the runtime.

## Bidirectional manual ownership

Persistent sessions support three ownership states:

- `automation`: MCP actions are accepted.
- `draining`: an ownership transfer is in progress.
- `manual`: automation is blocked and the original page is preserved.

Use `prisma_session_pause` to drain an active operation and
activate the existing browser tab.

Use `prisma_session_resume` only after the operator explicitly
returns control to automation.

Capture a fresh semantic snapshot after resumption. Previous
element references must not be reused.

Manual tabs are excluded from automatic expiration and are
preserved during daemon shutdown. Closed manual tabs are removed
from the registry during the next sweep.

The legacy `prisma_session_takeover` operation remains available
for permanent release.

Ownership is currently enforced at the persistent session daemon.
Selkies input arbitration and production shared Chrome attachment
require separate runtime integration.

## Selkies production runtime

The persistent session sidecar joins the existing
`prisma-selkies-lab` network namespace.

It does not launch Chrome or create another browser
profile. CDP remains bound to the private namespace.

### Host transport

The host socket lives at:

`~/.local/state/prisma-selkies/sessions/sessions.sock`

The directory uses mode 0700 and the socket uses
mode 0600. The sidecar runs with the host UID/GID.

This avoids systemd PrivateTmp namespace conflicts.

### Release packaging

Host Agent releases contain their own transport
modules under `src/prisma-transport`.

Canonical transport sources remain in
`apps/prisma/runtime`.

Synchronize and verify using:

```sh
bash deploy/prisma/sync-transport.sh
bash deploy/prisma/sync-transport.sh --check
```

### Lifecycle

The sidecar supports eight concurrent sessions.

Automation ownership expires after five minutes
of inactivity. Manual sessions do not expire.

The deployment helper checks for active sessions
before replacing the sidecar.

Failed activation restores the previous image
when one exists.

Session IDs are process-local. Structural memory
survives sidecar replacement through SQLite.

Physical Selkies input is not intercepted or locked.
Manual ownership is an automation-side guarantee.

### Operations

```sh
bash deploy/prisma/sessions.sh status
bash deploy/prisma/sessions.sh logs
```

No public CDP port or additional Chrome profile
is required.
