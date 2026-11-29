# File Intelligence REST and MCP

Scope: File Intelligence only. No migration of unrelated Orb MCP commands to REST.

Internal Runner: POST /v1/files/context, authenticated with the existing runner bearer token and Access where configured. Input: repository, immutable sha, path, depth (1–5). Never expose runner credentials to clients.

MCP github_file_context resolves the revision through GitHub history and requests static analysis from the Runner at the same SHA. If unavailable, it returns history with explicit not_indexed sections and warnings.

Planned public REST: POST /v1/files/context, /dependencies, /dependents, /tests, /history, /impact and /related. Public routes must reuse the same service, enforce repository authorization and resolve refs to immutable SHAs.

Deployment prerequisites: trusted TypeScript installation on Runner, updated Runner release, CI verification. Public REST context, history and impact routes are implemented in source, protected by verified Cloudflare Access identity and repository allowlist. Deployment and end-to-end verification pending. Static analysis is bounded and does not execute target code.
