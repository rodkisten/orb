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
`browser/automation`.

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
