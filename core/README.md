# Orb Core

Runtime-independent domain logic shared by the Worker MCP and VPS adapters.

Core must not import either runtime, Worker bindings, or host-specific APIs. Keep transport, authentication, secrets and execution adapters outside core.

Initial files are exact source copies for migration review; existing production imports remain unchanged until build and parity checks pass.

See [WORKLOG](WORKLOG.md).
