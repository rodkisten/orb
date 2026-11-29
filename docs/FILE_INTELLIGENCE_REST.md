# File Intelligence REST

Internal runner route: POST /v1/files/context. Existing runner bearer authentication applies. Body: repository, immutable sha, path, optional depth (1–5). Returns static context and evidence. HTTP 503 if compiler unavailable. No target code is executed.

Public API plan: POST /v1/files/context, /dependencies, /dependents, /tests, /history, /impact and /related under the same prefix. Public API must enforce repository authorization, resolve refs to immutable SHA, and share services with MCP. Do not expose the runner token to clients.

Current limitations: internal route only; TypeScript must be installed in trusted runner release; public API and history aggregation pending.
