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

## Client compatibility

`client.mjs` validates negotiated response envelopes.

The HTTP response header determines whether the response
uses the versioned contract. Legacy responses remain
compatible even when they contain their own version field.

`requestService` supports opt-in protocol negotiation.
The Job Engine requests protocol version 1 while retaining
support for older executors that return legacy JSON.

The MCP `job_status` and `job_wait` tools expose an additive
`protocol` field. Existing response fields remain available.

`formatProtocolSummary` provides a dependency-free text
representation for consumers. Actual CLI and terminal
renderer integration is a separate integration task.

## Rust CLI consumer

Validate a canonical result or an MCP object containing
a `protocol` field:

    orb result --file response.json
    orb result --json --file response.json
    cat response.json | orb result

Exit status policy:

- 0: confirmed success.
- 75: continuation or reconciliation required.
- 130: confirmed cancellation.
- Other nonzero codes: confirmed process failure or
  invalid input.

The command never executes a next action automatically.

Canonical JavaScript fixtures are exercised by Rust CLI
integration tests to detect cross-language incompatibility.

The default text output excludes arbitrary response data.
JSON output is intended for trusted programmatic consumers.

The existing Rodlog execution pipeline is unchanged.

### Rodlog presentation

    orb result --pretty --file response.json

Pretty mode reuses the existing Rodlog execution wrapper
to display a validated summary.

It never sends arbitrary response data to the renderer.
JSON output bypasses Rodlog entirely.

The renderer's process status cannot override the
operation's semantic exit code.

If rendering fails, the CLI falls back to plain text.
No original operation is restarted or retried.

Existing local execution and watch streaming remain
unchanged.
