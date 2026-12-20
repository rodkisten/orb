# Prisma Mosaico private list domain (opt-in)

The session Unix socket gains three strictly scoped operations: mosaico.list.identity,
mosaico.list.inspect and mosaico.list.add. The HTTP bridge rejects all mosaico.*
operations; do not expose these operations as public browser/CDP methods. The service
is disabled unless the local permission-restricted /run/prisma/mosaico-api-token
file contains the configured server-side Mosaico API token. Do not log or commit it.

The runtime selects only the tab owned by the session lease, checks the X account,
resolves recent observed list contracts from the registry, checks live membership
and ownership, and authorizes the exact pending addition with Mosaico before dispatch.
It returns only sanitized outcomes. Uncertain responses must be reconciled before
retry. No removal is exposed because the current Mosaico durable queue is for copy/add.
The catalog must actually contain matching observed versions, including response
schema, and is not seeded with guessed query IDs. Rates come from response headers.

This branch is not an activation or production validation. Before activation: validate
observed contract shapes on the live session, verify socket ACL and secret provisioning,
connect the Mosaico queue transport, verify timeout and account-change behaviors under
real CDP, validate all repository gates and run an explicitly scoped end-to-end copy.
