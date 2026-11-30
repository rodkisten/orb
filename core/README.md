# Orb Core

Runtime-independent domain logic shared by the Worker MCP and VPS adapters.

Core must not import either runtime, Worker bindings, or host-specific APIs. Keep transport, authentication, secrets and execution adapters outside core.

Initial files are exact source copies for migration review; existing production imports remain unchanged until build and parity checks pass.

See [WORKLOG](WORKLOG.md).

## Adapter migration map

| Capability | Canonical implementation | Worker adapter | VPS adapter |
| --- | --- | --- | --- |
| File intelligence | file-intelligence/service.ts | apps/api/src/mcp/file-intelligence.ts | vps/runtime.ts |
| File tool registration | file-intelligence/tools.ts | apps/api/src/mcp/file-intelligence.ts | vps/file-tools.ts |
| GitHub HTTP | github/github-client.ts | apps/api/src/mcp/github-client.ts | vps/runtime.ts |
| Schemas and repository policy | schemas.ts, contracts.ts | apps/api/src/mcp/shared.ts | core imports |

Paths outside core are repository-relative. Adapters own runtime bindings and telemetry sinks; core owns behavior. Migration status is source-level, not a claim of deployed parity. See WORKLOG.md for immutable source references and validation status.
