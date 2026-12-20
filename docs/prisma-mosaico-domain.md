# Prisma Mosaico private list domain (opt-in)

The session Unix socket gains three strictly scoped operations: mosaico.list.identity,
mosaico.list.inspect and mosaico.list.add. The HTTP bridge rejects all mosaico.*
operations; do not expose these operations as public browser/CDP methods. The service
is disabled unless permission-restricted `/run/prisma/mosaico-environment` selects
`development` or `production` and the matching protected server token exists.
Development uses `/run/prisma/mosaico-api-dev-token` and only
`https://dev.mosaico.migos.club`; production uses `/run/prisma/mosaico-api-token`
and only `https://mosaico.migos.club`. The mounted host directory is
`~/.local/state/prisma-selkies/sessions`. All configuration files must be
regular files with no group/world permission bits; never log or commit secrets.
Health and private identity advertise the selected environment, not the token.
Do not configure production until a scoped development validation passes.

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
