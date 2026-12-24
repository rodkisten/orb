# Orb Core

Runtime-independent domain logic shared by the Worker MCP and VPS adapters.

Core must not import either runtime, Worker bindings, or host-specific APIs. Keep transport, authentication, secrets and execution adapters outside core.

Initial files are exact source copies for migration review; existing production imports remain unchanged until build and parity checks pass.

See [WORKLOG](WORKLOG.md).

## Adapter migration map

| Capability                    | Canonical implementation     | Worker adapter                        | VPS adapter       |
| ----------------------------- | ---------------------------- | ------------------------------------- | ----------------- |
| File intelligence             | file-intelligence/service.ts | apps/api/src/mcp/file-intelligence.ts | vps/runtime.ts    |
| File tool registration        | file-intelligence/tools.ts   | apps/api/src/mcp/file-intelligence.ts | vps/file-tools.ts |
| GitHub HTTP                   | github/github-client.ts      | apps/api/src/mcp/github-client.ts     | vps/runtime.ts    |
| Schemas and repository policy | schemas.ts, contracts.ts     | apps/api/src/mcp/shared.ts            | core imports      |

Paths outside core are repository-relative. Adapters own runtime bindings and telemetry sinks; core owns behavior. Migration status is source-level, not a claim of deployed parity. See WORKLOG.md for immutable source references and validation status.

### Authentication

Canonical implementation: [auth/github-auth.ts](auth/github-auth.ts). Worker adapter: `apps/api/src/github-auth.ts`; VPS adapter: `vps/runtime.ts`. Credentials and telemetry are injected. Token cache is local to each process or isolate, bounded to 32 entries, refreshed on demand within 60 seconds of expiry. Concurrent requests for the same credential identity share an in-flight refresh. No shared secret storage or distributed cache is introduced.

### Telemetry

Canonical tracing and event contract: [telemetry/pulse.ts](telemetry/pulse.ts). All start values use performance.now(), converted to epoch milliseconds for startedAt. Worker adapter retains request-local environment and delegates to mcp/pulse-sink.ts; VPS uses its injected sink. No global mutable environment or shared telemetry backend is required. Sink failures do not alter operation results.

### Git utilities and mutations

Canonical helpers: redaction.ts, merge-policy.ts, github/code-search.ts, github/commit-edits.ts, github/failure-evidence.ts, github/commit-revert.ts. Worker compatibility exports preserve existing imports. github/mutations.ts owns generic resource writes, including repository allowlist and GitHub App requirement; runtime supplies transport and credentials. This does not yet migrate full Git, PR or issue tool registration or journal persistence.

Issue and label registration is canonical in github/issues.ts (four write tools). Worker delegates; VPS write registration is not enabled yet.

Comments, pull requests and configuration tool groups now live in github/comments.ts, github/pull-requests.ts and github/configuration.ts. Worker uses mutation-dependencies.ts for runtime injection. Environment writes remain fail-closed; secret listing returns names only. VPS registration is pending authorization review.
