# Prisma Selkies Automation

The automation sidecar attaches to the existing
Chrome instance through its private CDP endpoint.

## Guarantees

- No public CDP port.
- No new Chrome profile.
- No browser restart.
- Dedicated temporary automation tabs.
- Bounded declarative actions.
- No arbitrary JavaScript evaluation.
- Host-level batch serialization.

## Build

From the repository root:

    docker build \
      -f apps/prisma/runtime/Dockerfile.selkies \
      -t orb-prisma-automation:v1 \
      apps/prisma/runtime

## Runtime

The executor accepts a JSON batch on stdin.

Supported actions:

- tabs
- open
- navigate
- snapshot
- click
- fill
- press
- scroll
- wait
- close

Element references are scoped to the current
batch and snapshot.

## Limitations

- Global automation lock, not per-tab locks.
- Manual input is not excluded by the lock.
- Forced cancellation may leave temporary tabs.
- References are not persistent across batches.
- Redaction is best-effort.
- MCP registration is not yet available.
- The executor requires trusted local access.
