# Orb Core migration worklog

## 2026-11-29 — Phase 1: portable foundations

Source HEAD: [`759988c27968a98d05a31b8a0dcf4e756125652f`](https://github.com/rodkisten/orb/commit/759988c27968a98d05a31b8a0dcf4e756125652f) (main).

| Original (immutable)                                                                                                               | Destination                        | Status                          |
| ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ------------------------------- |
| [redaction.ts](https://github.com/rodkisten/orb/blob/759988c27968a98d05a31b8a0dcf4e756125652f/apps/api/src/mcp/redaction.ts)       | [redaction.ts](redaction.ts)       | Exact copy; integration pending |
| [merge-policy.ts](https://github.com/rodkisten/orb/blob/759988c27968a98d05a31b8a0dcf4e756125652f/apps/api/src/mcp/merge-policy.ts) | [merge-policy.ts](merge-policy.ts) | Exact copy; integration pending |

Both modules have no runtime imports. Existing Worker files are retained. Shared schemas and environment contracts require separation from repository-read; server transport and telemetry remain adapter concerns.

Validation: source inspected; runtime tests and workspace integration pending. No deployment or endpoint changes in this phase.

For future entries, record the source HEAD and immutable file links before each extraction. The commit containing this entry is available through Git history (avoid self-referential commit hashes).

## 2026-11-29 — Phase 2: shared contracts and schemas

Source HEAD: [`a42db2dac57a94b77c32759e59d7bd47b73c083b`](https://github.com/rodkisten/orb/commit/a42db2dac57a94b77c32759e59d7bd47b73c083b).

Source: [shared.ts](https://github.com/rodkisten/orb/blob/a42db2dac57a94b77c32759e59d7bd47b73c083b/apps/api/src/mcp/shared.ts).

- [schemas.ts](schemas.ts): portable Zod schemas and tool annotations.
- [contracts.ts](contracts.ts): minimal repository policy, allowlist and MCP reply helpers.
- Worker-specific McpEnv remains in the existing adapter until integration.
- Zod dependency will be declared in the core workspace package during integration; production imports unchanged.

Validation: inspected source and preserved schema definitions and helper behavior; automated tests pending.

## 2026-11-29 — Phase 3: tool registry

Source HEAD: [`e109d470754231a7761015e04301146a1908fe20`](https://github.com/rodkisten/orb/commit/e109d470754231a7761015e04301146a1908fe20).

Source: [server.ts](https://github.com/rodkisten/orb/blob/e109d470754231a7761015e04301146a1908fe20/apps/api/src/mcp/server.ts).

- [tool-registry.ts](tool-registry.ts): typed registry of all 13 existing registration groups in original order; runtime adapters supply implementations.
- [tool-registry.test.mjs](tool-registry.test.mjs): verifies unique groups, order and argument forwarding.
- Individual tool schemas and handlers remain in Worker until extraction; telemetry and transport remain outside the registry.

Validation: compared registration order against source; test added but not executed. Production imports unchanged.

## 2026-11-29 — Phase 4a: portable GitHub operations

Source HEAD: [`5a115319c8b99966994567f2eec04f01d97aa45a`](https://github.com/rodkisten/orb/commit/5a115319c8b99966994567f2eec04f01d97aa45a).

| Original                                                                                                                                   | Destination                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| [code-search.ts](https://github.com/rodkisten/orb/blob/5a115319c8b99966994567f2eec04f01d97aa45a/apps/api/src/mcp/code-search.ts)           | [github/code-search.ts](github/code-search.ts)                                          |
| [commit-edits.ts](https://github.com/rodkisten/orb/blob/5a115319c8b99966994567f2eec04f01d97aa45a/apps/api/src/mcp/commit-edits.ts)         | [github/commit-edits.ts](github/commit-edits.ts)                                        |
| [failure-evidence.ts](https://github.com/rodkisten/orb/blob/5a115319c8b99966994567f2eec04f01d97aa45a/apps/api/src/mcp/failure-evidence.ts) | [github/failure-evidence.ts](github/failure-evidence.ts)                                |
| [commit-revert.ts](https://github.com/rodkisten/orb/blob/5a115319c8b99966994567f2eec04f01d97aa45a/apps/api/src/mcp/commit-revert.ts)       | [github/commit-revert.ts](github/commit-revert.ts)                                      |
| [commit-journal.ts](https://github.com/rodkisten/orb/blob/5a115319c8b99966994567f2eec04f01d97aa45a/apps/api/src/mcp/commit-journal.ts)     | [github/commit-journal-contract.ts](github/commit-journal-contract.ts) (interface only) |

Pure helpers copied without changes. D1 journal implementation stays in Worker. GitHub transport and mutations still require injected auth and telemetry; do not copy redacted connector output into source. Production imports unchanged. Tests pending.

## 2026-11-29 — Phase 4b: injected GitHub transport and auth

Source HEAD: [`1a975d209c9e6667605d48106dbe4c073d4217bc`](https://github.com/rodkisten/orb/commit/1a975d209c9e6667605d48106dbe4c073d4217bc).

- [github-client.ts](https://github.com/rodkisten/orb/blob/1a975d209c9e6667605d48106dbe4c073d4217bc/apps/api/src/mcp/github-client.ts) → [github/github-client.ts](github/github-client.ts): injected fetch and observation; Bearer header reconstructed without credentials.
- [mutations.ts](https://github.com/rodkisten/orb/blob/1a975d209c9e6667605d48106dbe4c073d4217bc/apps/api/src/mcp/mutations.ts) → [github/mutations.ts](github/mutations.ts): injected auth and transport; retain allowlist and App-only writes.
- [commit-journal.ts](https://github.com/rodkisten/orb/blob/1a975d209c9e6667605d48106dbe4c073d4217bc/apps/api/src/mcp/commit-journal.ts) → [github/operation-digest.ts](github/operation-digest.ts): portable Web Crypto digest.

Production imports unchanged. Typecheck, formatting and tests pending.

## 2026-11-29 — Phase 5: file intelligence

Source HEAD: [`c934219682027ba9997107d5a7a54c2effa6728d`](https://github.com/rodkisten/orb/commit/c934219682027ba9997107d5a7a54c2effa6728d).

- [file-intelligence.ts](https://github.com/rodkisten/orb/blob/c934219682027ba9997107d5a7a54c2effa6728d/apps/api/src/mcp/file-intelligence.ts) → [file-intelligence/service.ts](file-intelligence/service.ts): injected GitHub transport, token and static index provider; preserve history, static-only mode and timings.
- [file-ranking.ts](https://github.com/rodkisten/orb/blob/c934219682027ba9997107d5a7a54c2effa6728d/apps/api/src/mcp/file-ranking.ts) → [file-intelligence/file-ranking.ts](file-intelligence/file-ranking.ts): exact copy.

Read full source using GitHub fallback. MCP registration and Runner credentials remain adapter concerns. Production imports unchanged. Typecheck and tests pending.

## 2026-11-29 — Phase 6: GitHub authentication

Source HEAD: [`e9949fb2d3e303e991b43aefd5f6686a3260c23e`](https://github.com/rodkisten/orb/commit/e9949fb2d3e303e991b43aefd5f6686a3260c23e).

Source: [github-auth.ts](https://github.com/rodkisten/orb/blob/e9949fb2d3e303e991b43aefd5f6686a3260c23e/apps/api/src/github-auth.ts).

- [auth/github-auth.ts](auth/github-auth.ts): preserve JWT signing, key normalization, bounded token cache and pending request deduplication; inject transport and telemetry.
- [auth/credentials-provider.ts](auth/credentials-provider.ts): credential loading contract for environment or secret-manager adapters.

No credentials copied. Infisical implementation, jose dependency declaration, production integration and tests pending.

## 2026-11-29 — Phase 7: telemetry

Source HEAD: [`7af6b7ba5a9a0e21abcdcf2b75e7ec6e11043b88`](https://github.com/rodkisten/orb/commit/7af6b7ba5a9a0e21abcdcf2b75e7ec6e11043b88).

Source: [pulse.ts](https://github.com/rodkisten/orb/blob/7af6b7ba5a9a0e21abcdcf2b75e7ec6e11043b88/apps/api/src/pulse.ts).

- [telemetry/pulse.ts](telemetry/pulse.ts): runtime-independent sink contract, per-instance AsyncLocalStorage trace context, original stage names and timing semantics; sink failures isolated.
- [telemetry/pulse.test.mjs](telemetry/pulse.test.mjs): nested async span correlation and sink failure isolation.

Requires Node async_hooks compatibility in Worker. Analytics Engine and VPS exporters remain adapter work. Tests not executed; production imports unchanged.

## 2026-11-29 — Phase 8a: Cloudflare composition root

Source HEAD: [`e7a40e8aa2e758e7ceaadd89e33188477cdb31e0`](https://github.com/rodkisten/orb/commit/e7a40e8aa2e758e7ceaadd89e33188477cdb31e0).

Sources: [pulse.ts](https://github.com/rodkisten/orb/blob/e7a40e8aa2e758e7ceaadd89e33188477cdb31e0/apps/api/src/pulse.ts), [server.ts](https://github.com/rodkisten/orb/blob/e7a40e8aa2e758e7ceaadd89e33188477cdb31e0/apps/api/src/mcp/server.ts), [file-intelligence.ts](https://github.com/rodkisten/orb/blob/e7a40e8aa2e758e7ceaadd89e33188477cdb31e0/apps/api/src/mcp/file-intelligence.ts).

- [mcp/runtime.ts](../mcp/runtime.ts): compose core auth, transport, telemetry and file intelligence with Worker bindings.
- [mcp/pulse-sink.ts](../mcp/pulse-sink.ts): preserve Analytics Engine event layout.

Staging only; production entrypoint, workspace dependency resolution and remaining MCP registration pending. No deployment or tests executed.

## 2026-11-29 — Phase 8b: workspace and registry integration

Source HEAD: [`e6385f782349ff0bfa3a5a7496b424105046cff4`](https://github.com/rodkisten/orb/commit/e6385f782349ff0bfa3a5a7496b424105046cff4).

- [server.ts](https://github.com/rodkisten/orb/blob/e6385f782349ff0bfa3a5a7496b424105046cff4/apps/api/src/mcp/server.ts): delegate to shared ordered registry; existing handlers preserved.
- [pnpm-workspace.yaml](https://github.com/rodkisten/orb/blob/e6385f782349ff0bfa3a5a7496b424105046cff4/pnpm-workspace.yaml): add core and mcp packages, manifests and typecheck configurations.

Lockfile regeneration, formatting and typecheck required before deployment. Runtime service migration remains pending.

## 2026-11-29 — Phase 9a: VPS composition root

Source HEAD: [`e8a59f4ffb2a231d4846cd2fa4a38225829a3905`](https://github.com/rodkisten/orb/commit/e8a59f4ffb2a231d4846cd2fa4a38225829a3905).

Sources: [core auth](https://github.com/rodkisten/orb/blob/e8a59f4ffb2a231d4846cd2fa4a38225829a3905/core/auth/github-auth.ts), [file intelligence](https://github.com/rodkisten/orb/blob/e8a59f4ffb2a231d4846cd2fa4a38225829a3905/core/file-intelligence/service.ts), [Worker runtime](https://github.com/rodkisten/orb/blob/e8a59f4ffb2a231d4846cd2fa4a38225829a3905/mcp/runtime.ts).

- [vps/runtime.ts](../vps/runtime.ts): persistent runtime composition, environment credential provider, injectable index and JSON telemetry sink.
- Workspace manifest and TypeScript configuration added.

Previous runner typecheck failed at image preparation (build_failed), before compiler execution. Lockfile, tests, listener, authorization and local index implementation pending. No deployment.

## 2026-11-29 — Phase 9b: VPS MCP handler

Source HEAD: [`14012166cee707f7be8ec2f7dd3701325a81c932`](https://github.com/rodkisten/orb/commit/14012166cee707f7be8ec2f7dd3701325a81c932).

Source: [file-intelligence registration](https://github.com/rodkisten/orb/blob/14012166cee707f7be8ec2f7dd3701325a81c932/apps/api/src/mcp/file-intelligence.ts).

- [vps/file-tools.ts](../vps/file-tools.ts): seven read-only file tools with original schemas and names.
- [vps/mcp-handler.ts](../vps/mcp-handler.ts): stateless JSON MCP request handler, constant-time bearer comparison, health route and per-request cleanup.

Internal staging only; static bearer is not OAuth. HTTP listener, OAuth, local index, remaining tools, lockfile and tests pending. No deployment.

## 2026-11-29 — Phase 9c: loopback HTTP listener

Source HEAD: [`18a5db25ee0b25b351f87771e17bd79a09d2f4bc`](https://github.com/rodkisten/orb/commit/18a5db25ee0b25b351f87771e17bd79a09d2f4bc).

Source: [VPS MCP handler](https://github.com/rodkisten/orb/blob/18a5db25ee0b25b351f87771e17bd79a09d2f4bc/vps/mcp-handler.ts).

- [vps/server.ts](../vps/server.ts): loopback-only Node HTTP bridge, 1 MiB body cap, startup credential validation, graceful shutdown.
- [vps/deploy/orb-mcp.service](../vps/deploy/orb-mcp.service): dedicated unprivileged service template; not installed.
- Add tsx startup command.

Local index deliberately unavailable; OAuth, lockfile, typecheck and deployment pending. Service requires provisioned user, checkout, pnpm and protected environment file.

## 2026-11-29 — Phase 9d: SQLite journal

Source HEAD: [`02bdacc58399f7c6077343fe826f6621445efa16`](https://github.com/rodkisten/orb/commit/02bdacc58399f7c6077343fe826f6621445efa16). Source contract: [commit-journal-contract.ts](https://github.com/rodkisten/orb/blob/02bdacc58399f7c6077343fe826f6621445efa16/core/github/commit-journal-contract.ts).

- [vps/commit-journal.ts](../vps/commit-journal.ts): native Node SQLite, WAL, atomic claims and conditional state transitions.
- [vps/commit-journal.test.mjs](../vps/commit-journal.test.mjs): exclusive claims and publication state test.

Not wired into mutations yet; tests not executed. Local index and deployment pending.

## 2026-11-29 — Phase 9d: local index and SQLite journal

Source HEAD: [`db446ecee32ab317fd6acdb1751d2677f30acec4`](https://github.com/rodkisten/orb/commit/db446ecee32ab317fd6acdb1751d2677f30acec4).

Sources: [runner file index](https://github.com/rodkisten/orb/blob/db446ecee32ab317fd6acdb1751d2677f30acec4/packages/runner-core/src/file-index.mjs), [git checkout](https://github.com/rodkisten/orb/blob/db446ecee32ab317fd6acdb1751d2677f30acec4/packages/runner-core/src/git-checkout.mjs), [D1 journal](https://github.com/rodkisten/orb/blob/db446ecee32ab317fd6acdb1751d2677f30acec4/apps/api/src/mcp/commit-journal.ts).

- VPS local index reuses existing compiler and immutable checkout, with fresh installation token on cache miss.
- SQLite journal implements atomic claim and conditional record, preventing published-state regression; unit test added.
- Journal not wired to mutation tools yet. Node 22.13+ recommended for node:sqlite. Lockfile, tests and deployment pending.

## 2026-11-29 — Phase 9e: staged installer

Source HEAD: [`124b3293e2b392429597d4015bde2d1cba8fc0fe`](https://github.com/rodkisten/orb/commit/124b3293e2b392429597d4015bde2d1cba8fc0fe). Source: [systemd unit](https://github.com/rodkisten/orb/blob/124b3293e2b392429597d4015bde2d1cba8fc0fe/vps/deploy/orb-mcp.service).

Added idempotent install-only script, private state directory and provisioning instructions. User reported green local typechecks and tests; not independently reproduced. Installer not executed. OAuth and automated Infisical injection pending.

## 2026-11-29 — Phase 9f: provisioning and secret-provider launcher

Source HEAD: [`93a6fccc883174651291a72ed80edfb67a606c6a`](https://github.com/rodkisten/orb/commit/93a6fccc883174651291a72ed80edfb67a606c6a). Source: [service unit](https://github.com/rodkisten/orb/blob/93a6fccc883174651291a72ed80edfb67a606c6a/vps/deploy/orb-mcp.service).

Added initial clean-checkout provisioning with frozen install and validation gates, optional Infisical CLI injection, and service launcher. Existing installation refused; no activation, upgrade, OAuth or token renewal. CLI compatibility and scripts not tested on VPS.

## 2026-11-29 — Phase 9g: validated release updates

Source HEAD: [`194047b9e1321c077f744d8fce6c830e0040b8e8`](https://github.com/rodkisten/orb/commit/194047b9e1321c077f744d8fce6c830e0040b8e8). Source: [provisioning](https://github.com/rodkisten/orb/blob/194047b9e1321c077f744d8fce6c830e0040b8e8/vps/deploy/provision.sh).

Added release staging, frozen dependency installation, typecheck and test gates, serialized switch and health-check rollback for active service. Existing Infisical instance retained. Scripts not executed; no service activation. Previous release retention requires operator review before another update.

## Phase 9h: system runtime PATH

Source [764ab43ea056c19aeade673486f53c915a3c3bd0](https://github.com/rodkisten/orb/commit/764ab43ea056c19aeade673486f53c915a3c3bd0), [installer](https://github.com/rodkisten/orb/blob/764ab43ea056c19aeade673486f53c915a3c3bd0/vps/deploy/install.sh). User trace confirmed Vite Plus runtime under personal home, unavailable under sudo. Explicit system PATH and direct Node launch; system runtime provisioning and service verification pending.

## Phase 9i: runtime discovery

Source [40cbbbda87ca983df274041820a53f783a617b36](https://github.com/rodkisten/orb/commit/40cbbbda87ca983df274041820a53f783a617b36), [installer](https://github.com/rodkisten/orb/blob/40cbbbda87ca983df274041820a53f783a617b36/vps/deploy/install.sh). Added unprivileged runtime discovery with conventional locations and version manager candidates before VP fallback. Discovery does not install or elevate user-controlled binaries. Runtime verification pending on VPS.

## Phase 10a: shared file tool registration

Source [3451571fb2a2b091a2e5d4147ab2435428eaa706](https://github.com/rodkisten/orb/commit/3451571fb2a2b091a2e5d4147ab2435428eaa706); [VPS registry](https://github.com/rodkisten/orb/blob/3451571fb2a2b091a2e5d4147ab2435428eaa706/vps/file-tools.ts), [Worker registry](https://github.com/rodkisten/orb/blob/3451571fb2a2b091a2e5d4147ab2435428eaa706/apps/api/src/mcp/file-intelligence.ts). Shared seven tool definitions in core; both adapters delegate registration. Worker service extraction remains pending. Added SDK type dependency; lockfile regeneration and typecheck pending. No infrastructure changes.

## Phase 10b: Worker file intelligence adapter

Source [2b4be7d098ddf459ad24be5ae439988e599aa310](https://github.com/rodkisten/orb/commit/2b4be7d098ddf459ad24be5ae439988e599aa310), [Worker implementation](https://github.com/rodkisten/orb/blob/2b4be7d098ddf459ad24be5ae439988e599aa310/apps/api/src/mcp/file-intelligence.ts), [shared service](https://github.com/rodkisten/orb/blob/2b4be7d098ddf459ad24be5ae439988e599aa310/core/file-intelligence/service.ts). Worker now delegates history, context, impact and selection to core; existing HTTPS runner request, access headers, timeout and pulse observer retained in adapter. REST callers retain factory export. Typecheck and runtime parity tests pending. No deployment changes.

## Phase 10c: shared transport and contracts

Source [c899e1501e755f05b1a9f99b7f062cff4a187fc4](https://github.com/rodkisten/orb/commit/c899e1501e755f05b1a9f99b7f062cff4a187fc4); [Worker client](https://github.com/rodkisten/orb/blob/c899e1501e755f05b1a9f99b7f062cff4a187fc4/apps/api/src/mcp/github-client.ts), [Worker contracts](https://github.com/rodkisten/orb/blob/c899e1501e755f05b1a9f99b7f062cff4a187fc4/apps/api/src/mcp/shared.ts). Worker delegates GitHub HTTP primitives, schemas, repository authorization and response serialization to core. Existing Worker pulse observer and public import paths retained. Compilation and contract tests pending. No infrastructure changes.

## Phase 10d: shared GitHub authentication

Source [a24d109e21c3566df071954bca243efebe7d73f8](https://github.com/rodkisten/orb/commit/a24d109e21c3566df071954bca243efebe7d73f8); [Worker auth](https://github.com/rodkisten/orb/blob/a24d109e21c3566df071954bca243efebe7d73f8/apps/api/src/github-auth.ts), [core auth](https://github.com/rodkisten/orb/blob/a24d109e21c3566df071954bca243efebe7d73f8/core/auth/github-auth.ts). Worker delegates JWT signing, key normalization, token caching and concurrent refresh deduplication to core. Preserved public credential type and Worker pulse callbacks. Cache remains process/isolate-local, not distributed. Typecheck and parity tests pending. No infrastructure changes.

## Phase 10e: shared Pulse telemetry

Source [199f3be1856481e20d7700e34f3e4ca837b5cd17](https://github.com/rodkisten/orb/commit/199f3be1856481e20d7700e34f3e4ca837b5cd17); [Worker pulse](https://github.com/rodkisten/orb/blob/199f3be1856481e20d7700e34f3e4ca837b5cd17/apps/api/src/pulse.ts), [core pulse](https://github.com/rodkisten/orb/blob/199f3be1856481e20d7700e34f3e4ca837b5cd17/core/telemetry/pulse.ts), [Worker sink](https://github.com/rodkisten/orb/blob/199f3be1856481e20d7700e34f3e4ca837b5cd17/mcp/pulse-sink.ts). Worker delegates trace/span generation and monotonic timing to core; request-scoped environment uses separate AsyncLocalStorage, including explicit per-event override. Analytics Engine layout and public API preserved. Typecheck and runtime tests pending. No infrastructure changes.

## Phase 11: Git utilities and mutation consolidation

Source [684479a645812c57d18101905b3fd2a265c86aef](https://github.com/rodkisten/orb/commit/684479a645812c57d18101905b3fd2a265c86aef). Six byte-identical Worker modules replaced by compatibility reexports: [redaction](https://github.com/rodkisten/orb/blob/684479a645812c57d18101905b3fd2a265c86aef/apps/api/src/mcp/redaction.ts), [merge-policy](https://github.com/rodkisten/orb/blob/684479a645812c57d18101905b3fd2a265c86aef/apps/api/src/mcp/merge-policy.ts), [code-search](https://github.com/rodkisten/orb/blob/684479a645812c57d18101905b3fd2a265c86aef/apps/api/src/mcp/code-search.ts), [commit-edits](https://github.com/rodkisten/orb/blob/684479a645812c57d18101905b3fd2a265c86aef/apps/api/src/mcp/commit-edits.ts), [failure-evidence](https://github.com/rodkisten/orb/blob/684479a645812c57d18101905b3fd2a265c86aef/apps/api/src/mcp/failure-evidence.ts), [commit-revert](https://github.com/rodkisten/orb/blob/684479a645812c57d18101905b3fd2a265c86aef/apps/api/src/mcp/commit-revert.ts). [Mutation adapter](https://github.com/rodkisten/orb/blob/684479a645812c57d18101905b3fd2a265c86aef/apps/api/src/mcp/mutations.ts) delegates to core with existing auth and telemetry. Full Git/PR/issue registration and journal persistence remain separate. Typecheck pending. No infrastructure changes.

## Phase 12: issues and labels

Source [4414335d1b72fd97cc81e6c35a90f92e26f98bc2](https://github.com/rodkisten/orb/commit/4414335d1b72fd97cc81e6c35a90f92e26f98bc2); [original registration](https://github.com/rodkisten/orb/blob/4414335d1b72fd97cc81e6c35a90f92e26f98bc2/apps/api/src/mcp/issues.ts). Four issue/label tools moved to core with injected mutation dependencies; Worker delegates. VPS registration deliberately not enabled until write authorization and parity checks are reviewed. Typecheck pending. No infrastructure changes.

## Phase 13: operation identity

Source [c7ec130adf4e9ea9334daff839c6323f5c29cd46](https://github.com/rodkisten/orb/commit/c7ec130adf4e9ea9334daff839c6323f5c29cd46); [D1 journal](https://github.com/rodkisten/orb/blob/c7ec130adf4e9ea9334daff839c6323f5c29cd46/apps/api/src/mcp/commit-journal.ts). Byte-identical operation digest replaced by core reexport. D1 state transition behavior unchanged; SQLite parity remains pending. No infrastructure changes.

## Phase 14: comments, pull requests and configuration

Source [2e0e8b887901418c5ddf3c0ae5b892810881cdc6](https://github.com/rodkisten/orb/commit/2e0e8b887901418c5ddf3c0ae5b892810881cdc6). [comments](https://github.com/rodkisten/orb/blob/2e0e8b887901418c5ddf3c0ae5b892810881cdc6/apps/api/src/mcp/comments.ts), [pull-requests](https://github.com/rodkisten/orb/blob/2e0e8b887901418c5ddf3c0ae5b892810881cdc6/apps/api/src/mcp/pull-requests.ts), [configuration](https://github.com/rodkisten/orb/blob/2e0e8b887901418c5ddf3c0ae5b892810881cdc6/apps/api/src/mcp/configuration.ts). Twelve tool definitions extracted into core with injected GitHub dependencies. Worker delegates via shared dependency factory. Existing ownership, expected-head and environment-write protections retained. VPS write registration remains disabled; compilation and parity pending. No infrastructure changes.

## 2026-12-01 — Orbot / Infisical connector recovery

Verified production incident and recovery. The public Infisical hostname was protected by Cloudflare Access and returned HTTP 302 before requests reached Infisical, while the same container was already safely bound to `127.0.0.1:8093` and returned HTTP 200 locally. Human CLI profiles are instance-bound; services must use the `orb-vps` Machine Identity with Universal Auth over loopback.

GitHub MCP failures were independent. Sanitized diagnostics showed the Worker authenticated as GitHub App `ploocky` (App ID `5784353`) while using Installation ID `187843132`, which belongs to the dedicated Orbot identity. The coherent Orbot trio was synchronized to the `production` environment using `tooling/scripts/sync-orbot-production.sh`, followed by API-only deployment run `46758259070`. Worker deployment `483606f0-a85c-4748-9437-f9ca231dd6fb` restored `github_repository_snapshot`, `github_workflow_runs_list` and `github_tree_list`.

A failed temporary workflow confirmed that `ORB_INFISICAL_*` credentials are scoped to the `infisical-bootstrap` environment rather than `production`; the temporary workflow and trigger were removed. Remaining work: provision the Host Agent Machine Identity in its private user environment. Full incident notes: [Orbot / Infisical recovery runbook](../docs/runbooks/orbot-infisical-recovery-2026-12-01.md).

## 2026-12-01 — Machine Identity delivery and deploy guardrails

Continuation of the Orbot/Infisical recovery:

- Host Agent example configuration now targets `http://127.0.0.1:8093` and sets both `INFISICAL_API_URL` and `INFISICAL_DOMAIN`.
- `tooling/scripts/github-app-preflight.mjs` validates App ID, private key identity and Installation ID against GitHub before Worker deployment; CI covers valid identity, App mismatch, installation 404 and inconsistent installation metadata.
- `POST /admin/infisical-machine-identity` accepts only a Machine Identity client ID/secret through the existing Access + Host Agent Bearer boundary. Candidate credentials must authenticate and read `prod/orb` before the private environment file is changed.
- Machine Identity persistence is atomic, mode 0600, de-duplicates managed keys and refuses unexpected Infisical endpoints or unsafe values.
- `.github/workflows/sync-host-infisical.yml` separates secret scopes intentionally: `infisical-bootstrap` reads the scoped bootstrap credentials and mints an Orbot installation token; `production` receives only the Machine Identity and provisions the Host Agent over the authenticated tunnel.
- No secret values are transported through workflow outputs, artifacts, repository files or logs.

Validation pending at commit time: full CI, Host Agent self-update, workflow execution and final `host_info` proof.

## 2026-12-01 — Recovery hardening validation

Validated the recovery guardrails through the live Orb stack:

- GitHub App deployment preflight passed in production API deployment and now blocks incoherent App ID/private key/Installation ID before Worker publication.
- Host Agent runtime tests and full CI matrix passed on formatted SHA `a79f90956bdc206c0002fef27ad3ed46655d25d7`.
- Host Agent self-update `c68316c1-bc90-4587-b958-9e1a5ea4c4ea` activated that runtime and reported `healthy`.
- `sync-host-infisical.yml` run `46760458819` reached the Infisical origin but Universal Auth returned HTTP 401. Historical run `46477225686` had returned HTTP 200 for the same scoped flow, so the bootstrap Machine Identity credentials are stale/revoked rather than blocked by Cloudflare Access.
- Added `deploy/host-agent/recover-infisical-identity.sh` to recover the current Machine Identity from the root-owned native MCP environment, validate it against loopback Infisical, atomically provision the Host Agent with rollback, and repair GitHub environment secrets without printing values.
- Production run `46760334248` exposed a separate literal-redaction corruption in `.github/workflows/deploy.yml`: API and frontend deploys completed, but web verification hit a shell quote error. Seven literal `[REDACTED]` fragments in Access/Bearer header lines were repaired in `deaaabb4fe70868afe1ea4e3d24b6b84abe81f48`.
- Post-repair blob inspection found zero literal `[REDACTED]` fragments, and Host Agent `bash-check` job `65e9c9e8-a6cc-4f7e-ade9-1f5b09bb0522` succeeded on the synchronized checkout.

Remaining end-to-end gate: rerun CI/production with the repaired workflow, then execute the root-safe Machine Identity recovery once and rerun `sync-host-infisical.yml`.

## 2026-12-01 — Final production proof

Formatted SHA `21b44d62054cc5ea251b37aad0e29b64c3259f5e` passed the complete CI matrix. Production run `46761948965` completed successfully with API, web, domain verification and federated-module verification all green. Host Agent self-update `a17860b2-5342-4c89-a9da-596a1340b21a` activated the same SHA and reported healthy.

The only remaining privileged operation is Machine Identity recovery from root-owned `/etc/orb-mcp.env`; this is intentionally outside the unprivileged Host Agent boundary.

## 2026-12-01 — Infisical credential-mode recovery

A failed root recovery proved that `/etc/orb-mcp.env` does not necessarily carry Universal Auth fields. The VPS secret provider already supports `INFISICAL_TOKEN` compatibility mode, while the first Host Agent recovery script incorrectly required `INFISICAL_CLIENT_ID` and `INFISICAL_CLIENT_SECRET`.

The Host Agent and recovery path now support both `universal-auth` and `token` modes. Credential persistence is mutually exclusive and atomic, runtime diagnostics expose `authMode`, the generic endpoint is `/admin/infisical-credentials` with the old Machine Identity path retained as an alias, and the GitHub sync workflow falls back to `ORB_INFISICAL_TOKEN` when Universal Auth is unavailable.

Pre-deploy validation on the real VPS checkout succeeded: `bash-check` job `84042956-d3bd-4f05-a526-4eb1c660bd25` and `node-test` job `2a762db3-c0de-4808-a4c9-27ddaeb2dc3c`.

## 2026-12-01 — Removed CLI from Infisical credential verification

The root recovery successfully validated the existing `INFISICAL_TOKEN` against loopback Infisical and read `prod/orb`, but the Host Agent then rolled back because its own probe repeated validation through the Infisical CLI. This created a false negative after a successful direct API proof.

Runtime `7887ab2eb86341220e1ab4405571723066e3b408` now validates both token and Universal Auth directly against the local Infisical HTTP API. Sanitized failure diagnostics were added to the recovery script. Real VPS `bash-check` and `node-test` passed before self-update, and Host Agent self-update `ffba2b57-7beb-44de-aaf2-549c3e21b86d` activated the corrected runtime with healthy status.

## 2026-12-02 — Orbot / Infisical recovery closed

The recovery is complete. Local recovery validated the existing `INFISICAL_TOKEN`, Host Agent persisted it, and GitHub environments received the token without exposing values. Live `host_info` reports `configured=true`, `authMode=token`, `localLogin=succeeded`, `secretsStatus=200`, and `canReadOrbSecrets=true`.

A final automation issue was found and removed: the sync workflow was unnecessarily round-tripping the token through the public Infisical hostname, where it received HTTP 401 despite working locally. Workflow `sync-host-infisical.yml` now provisions from the production GitHub secret directly into the authenticated Host Agent, which validates against loopback Infisical.

End-to-end proof: workflow run `46775352656` completed successfully. The durable architecture is now GitHub production secret → Host Agent → `127.0.0.1:8093`; the public Infisical hostname remains for the human UI behind Cloudflare Access.

## 2026-12-02 — Direct VPS exec channel completed

Completed the secure bridge from ChatGPT/Orb MCP to direct Host Agent execution.

The Host Agent already had `/v1/exec`, local-only checkout execution, executable allowlisting, bounded timeouts, persistent jobs/logs and terminal notifications. The missing pieces were credential distribution and MCP exposure.

Added atomic `ORB_EXEC_TOKEN` persistence and live rotation through `POST /admin/exec-token`. Administrative `ORB_HOST_TOKEN` and direct exec credentials remain intentionally non-interchangeable. Added tests proving token rotation without restart, rejection of admin-token reuse and 0600 persistence.

Added MCP tools `host_exec`, `host_exec_list`, `host_exec_status`, `host_exec_logs` and `host_exec_cancel` using a dedicated Worker binding `ORB_HOST_AGENT_EXEC_TOKEN`.

Workflow `rotate-host-exec-token.yml` generated and synchronized a new token, provisioned the live Host Agent and successfully executed `node --version` through `/v1/exec` in run `46776484223`. API production run `46776517290` completed successfully with the new secret and MCP discovery smoke requiring the exec tools.

Host Agent runtime at validation: `cf2233080de1c245fca7f293200ecde0f57ed848`. Existing connector sessions may need one catalog refresh before the newly deployed MCP tools appear.

## 2026-12-02 — Node Runner Git-aware workspaces

Investigated the report that the Node.js Runner could neither pull nor run Git commands.

Root cause: the isolated Runner deliberately fetched the requested immutable SHA in a trusted preparation phase, exported tracked files with `git archive`, discarded `.git`, and then executed jobs with `--network=none`. Therefore local Git introspection had no repository metadata and remote `git pull` was intentionally impossible.

Implemented a split fix that preserves the trust boundary:

- Node base image explicitly installs `git` and CA certificates.
- Node/npm/pnpm checkouts now materialize a shallow, credential-free `.git` database from the already authenticated bare fetch.
- The workspace is detached at the exact requested SHA, keeps a public GitHub `origin`, removes transient `FETCH_HEAD`, and verifies a clean status before preparation continues.
- Execution copies `.git` into `/scratch` and requires `git rev-parse --verify HEAD` before the task, emitting `git_workspace_ready`.
- Runtime remains offline and receives no GitHub token.
- New MCP tool `runner_submit_ref` resolves an allowlisted branch through the Orbot GitHub App and queues the exact resolved SHA, providing the safe equivalent of “pull branch and run task”.
- Production MCP smoke now requires `runner_submit_ref`.

Validation on the real VPS checkout passed Node tests, typecheck and Bash checks. The integration test proves clean `git status`, exact HEAD, public origin and no credential material in Git config.

Live isolated Runner activation remains protected by the root-owned administrative supervisor and must be upgraded separately from the Host Agent.

## 2026-12-02 — Direct local Git tasks

Completed the Node Runner Git contract by adding allowlisted `git-status`, `git-head`, `git-log` and `git-diff` tasks. Builder preparation rejects those tasks for non-Node profiles. Final VPS validation passed Node tests (`eb5a6a16-0c0d-4932-ab31-34602c55f53f`) and typecheck (`ad1d294f-52de-4a2c-8cc4-7d1568775190`).

Together with `runner_submit_ref`, the Runner now separates local repository introspection from remote synchronization: local Git tasks execute inside the network-isolated container, while branch refresh resolves through the GitHub control plane to an immutable SHA before queueing.

## 2026-12-02 — Git checkout parity for every isolated runner

Generalized the Node Git workspace model to every supported language profile. Rust and Python no longer reject local `git-*` tasks, and checkout now materializes the same shallow credential-free `.git` metadata for TypeScript, npm, Rust and Python repositories.

Rust and Python base Dockerfiles now install Git explicitly. Added base-image contract tests and replaced the previous non-Node rejection test with profile-wide Git task coverage.

Added `deploy/runner/refresh-base-images.sh`: the root-owned administrative activation resolves upstream Node/Rust/Python images to immutable digests, publishes all three Orb runner bases through the runner-owned rootless Docker builder, pulls each published digest, proves `git --version` with networking disabled, and atomically updates all four runtime image bindings including npm. The helper has its own environment rollback, and atomic release activation additionally snapshots/restores `/etc/orb-runner.env` if later runtime activation fails.

Real VPS validation at `f75cb52d47b0588fa357d152d0ac4e303d0c380c`: node-test, typecheck and bash-check succeeded. Live activation remains protected by the administrative supervisor.

## 2026-12-02 — All-profile image refresh activation retry

The first root-owned activation for all-profile Git parity failed before replacing the live Runner; `runner_info` remained on `855a3aed4f92b94c45b267ae3bcb60f0ece10309`.

Static review of the new rootless base-image refresh found that `resolve-images.sh` invokes `node` by command name while the refresh environment did not explicitly expose the trusted runtime path. The refresh now prepends `/opt/orb/runtime/bin` to its restricted PATH.

Real VPS validation at `d5ad8d98efc573d5539edeb6c04cc870521d476f`: node-test, typecheck and bash-check all succeeded. A new administrative activation is required; the existing live Runner was left unchanged by the failed attempt.

## 2026-12-02 — Rootless base-image staging boundary fix

The second all-profile Runner activation still left the live release unchanged. Direct inspection from the Host Agent confirmed the security boundary itself was blocking the new helper: `/opt/orb-admin` is root-owned mode 0700, so the `orb-runner` user cannot traverse into `/opt/orb-admin/source/deploy/runner`.

The base-image refresh no longer asks `orb-runner` to execute scripts from the private administrative checkout. Root now copies only `resolve-images.sh`, `publish-images.sh` and the three language Dockerfiles into an ephemeral staging directory under `/var/lib/orb-runner`, changes ownership of the staging root to `orb-runner`, and keeps the complete administrative source tree inaccessible.

Contract tests now require the rootless staging boundary explicitly. Real VPS validation at `19d053b403370ddcb5255d92b691591c70f2e823`: node-test, typecheck and bash-check succeeded.

## 2026-12-02 — Runner base builds moved out of privileged activation

After repeated activation failures at the root/rootless boundary, base-image compilation was removed from the VPS upgrade path entirely.

New workflow `runner-base-images.yml` builds and publishes Node/Rust/Python bases in GitHub Actions, pins upstream images by digest, publishes release-SHA and `prepared` tags, and proves Git inside each published digest.

The VPS `refresh-base-images.sh` now performs only authenticated registry resolution, immutable digest selection, pull, offline Git smoke and atomic environment binding updates. Contract tests explicitly reject reintroducing `docker buildx build`, `publish-images.sh` or rootless staging into activation.

Real VPS validation at `85ef28bae92ab59d634b33307bbfd358f29888a7`: node-test, typecheck and bash-check succeeded.

## 2026-12-02 — Runner base packages moved to repo-owned GHCR namespace

The first CI-owned base-image publication built all three profiles successfully but GHCR rejected the pushes to the historical `runner-base-*` packages with `permission_denied: read_package`. Those packages predate the repository-scoped Actions ownership model.

CI now publishes new repository-owned packages:

- `ghcr.io/rodkisten/orb-runner-base-node`;
- `ghcr.io/rodkisten/orb-runner-base-rust`;
- `ghcr.io/rodkisten/orb-runner-base-python`.

Images carry `org.opencontainers.image.source=https://github.com/rodkisten/orb` and release revision labels. The VPS resolver consumes the matching new package names. Real checkout validation at `884525f3fd79e44f226e49051c397bb63398e1c8`: node-test, typecheck and bash-check succeeded.
