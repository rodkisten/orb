# Orb Universal Response Protocol

Version: 1

Shared development-operation response contract for Runner,
Host Agent, Orb API, MCP and CLI.

## Guarantees

- Explicit protocol version.
- Operation and trace identifiers.
- Typed operation statuses and errors.
- Execution duration and exit codes.
- Structured diagnostics, artifacts and evidence.
- Explicit continuation and retry semantics.
- Cursor-based pagination.
- JSON serialization and runtime validation.

A successful result requires evidence.
An ambiguous external outcome requires reconciliation.
Nonterminal operations must advertise continuation.

The protocol includes defensive redaction for common
credential fields and patterns. Redaction is defense in
depth, not a substitute for preventing secrets from
entering operation payloads.

## Runtime

Import `createOrbResult`, `assertOrbResult`,
`serializeOrbResult` and `OrbProtocolError` from
`core/protocol/result.mjs`.

TypeScript declarations are available alongside the runtime.

## Tests

    pnpm test:protocol

## Compatibility

Existing endpoints retain their current response shapes
until their protocol adapters are integrated and tested.
The shared contract alone does not migrate existing clients.

## Standalone service distribution

The canonical protocol source remains in `core/protocol`.

Runner and Host Agent releases distribute generated copies
inside their existing `src/protocol` directories. These
copies must not be edited directly.

After changing the canonical runtime or declarations:

    pnpm protocol:sync
    pnpm protocol:check
    pnpm test:protocol

The parity check rejects missing or divergent copies.
The root test suite also checks protocol parity.

Keeping the runtime inside each service source directory
preserves the existing standalone installation, immutable
release, upgrade and rollback mechanisms.

## HTTP negotiation

Legacy JSON responses remain the default.

Clients may request the versioned envelope using:

    X-Orb-Protocol: 1

Unsupported versions are rejected before request execution.
Binary downloads and SSE streams retain their existing
transport formats.
