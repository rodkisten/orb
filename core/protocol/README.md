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
