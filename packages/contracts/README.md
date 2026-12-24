# Orb Contracts

Shared runtime-independent contracts used by Orb applications.

## Prisma transport

The canonical implementation lives in src/prisma/.

The Prisma runtime and standalone Host Agent retain byte-identical
distribution copies for independent packaging.

Edit the canonical implementation, then synchronize:

    bash deploy/prisma/sync-transport.sh --write

Verify distribution integrity:

    bash deploy/prisma/sync-transport.sh --check
    pnpm --filter @orb/contracts test

Distribution copies must not be edited independently.

Protocol versions, request validation, error sanitization and
standalone runtime compatibility must remain stable unless an
explicit protocol migration is introduced.
