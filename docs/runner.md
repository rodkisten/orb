# Orb Runner

Canonical architecture and operating guide. Validated runtime: 2c94116 (2026-12-15). See [validation](runner-validation.md), [administration](runner-admin-deployment.md), [artifacts](runner-artifacts.md) and [deployment bootstrap](../deploy/runner/README.md).

## Choose an execution surface

| Surface                  | Purpose                                                       | Persistence            |
| ------------------------ | ------------------------------------------------------------- | ---------------------- |
| Host Agent               | Trusted VPS checkout operations, deployments and host tooling | Real host files        |
| Fixed Runner task        | Standard checks, builds and diagnostics at an immutable SHA   | None                   |
| dev-exec (V1)            | Custom executable and argv in an isolated container           | None                   |
| dev-exec-patch (V2.1)    | Custom command plus reviewable cumulative Git patch           | Immutable artifact     |
| Developer session (V2.2) | Multiple commands against evolving Git-visible workspace      | Checkpoint generations |

The Host Agent is not a sandbox. Prefer Runner for untrusted repository code. Fixed tasks test/typecheck/build/format reject argument overrides; use dev-exec for custom argv. The first argument is the executable; subsequent arguments are passed separately, without implicit shell interpolation. An explicit shell is possible if installed in the image. Repository authorization and immutable 40-character commit SHA remain mandatory. Branch resolution via runner_submit_ref happens in the trusted control plane.

## Architecture

MCP Worker -> Cloudflare Access -> runner.orb.migos.club -> loopback HTTP service (127.0.0.1:8789) -> SQLite queue and shared execution admission -> trusted preparation -> dedicated rootless Docker -> bounded output/checkpoints.

Preparation can access the network: fetch exact Git SHA, reconstruct credential-free shallow Git metadata, validate lockfiles and dependency profile, install pinned dependencies, build digest-pinned image, register repository/SHA/runtime preparation identity. Concurrent requests for the same revision share preparation. TypeScript/pnpm, npm, Rust/Cargo and Python profiles are supported; Python needs hashed wheel dependencies, Rust Cargo.lock. Patch/session wrappers require Node inside the prepared image; live acceptance so far is Node/pnpm, not every language profile.

Execution copies /workspace into /scratch; dependencies are linked from immutable image. Git metadata is retained across profiles. Runtime pnpm uses offline=true and verify-deps-before-run=false, preserving preparation-time frozen install verification. Remote git pull is unavailable in offline execution.

## Isolation and limits

- Dedicated rootless Docker; digest-pinned image, pull=never.
- Network none, read-only root, UID/GID 10001, dropped capabilities, no-new-privileges.
- No host mounts, Docker socket or host credentials in job containers.
- Writable tmpfs: /tmp 128 MiB and /scratch 512 MiB.
- Developer tasks: 600 seconds, 4 GiB memory, 2 CPU, 128 PIDs, 1 MiB captured command output; Node heap 3072 MiB. Other task limits depend on execution plan.
- Up to 64 argv entries and 6000 encoded bytes; NUL rejected.
- Developer tasks cannot select persistent fast mode.
- Shared concurrency defaults to two, configurable 1–4. Session work also uses storage gate.

## Jobs and logs

queued -> running -> succeeded / failed / timed_out / canceled. Session execution returns a regular job ID with task session-operation, recorded as running for administrative drain even while awaiting a slot. Poll status and cursor-paginated logs; cancel by job ID. Watch pretty/json/raw formats; watch all tags concurrent output. Command timing is not total queue/preparation latency. Interrupted jobs require explicit operator recovery after orphan cleanup; do not replay automatically.

## Developer sessions

A session is not a long-running container or Docker volume. Each command starts a fresh isolated container from the same immutable base SHA. The trusted wrapper receives the previous cumulative patch on stdin, verifies checksum and base identity, checks clean tracked workspace, applies the patch, executes argv, and generates a new cumulative binary-safe patch on stdout. Command output goes separately to logs. Only successful, validated, cleanup-confirmed execution publishes a checkpoint. Failed/canceled commands retain the previous checkpoint (publication/cancellation race remains a hardening item).

Registry: sessions.sqlite; checkpoint store: session-checkpoints.sqlite. States creating, ready, busy, closing, closed, failed, expired. A lease serializes commands; checkpoint generation is separate from lease generation. Compare-and-swap publication prevents stale writes. Rollback republishes an older checkpoint as a new generation, never rewinds the generation counter.

Defaults: eight sessions, one-hour renewable TTL (1 second to 24 hours), five retained generations, 8 MiB per patch, 320 MiB aggregate logical checkpoint payload budget. SQLite WAL/index overhead is not included in that budget. Collection runs periodically; closing removes checkpoint history. Ignored files, dependency installs, caches and process state are not persisted. No automatic commit or host patch application. Session volume adapter and database maintenance helpers exist but are not wired into production session persistence.

## CLI quickstart

```bash
sudo orb-runner info
sudo orb-runner submit REPO SHA dev-exec pnpm --filter @orb/api typecheck
sudo orb-runner watch JOB
sudo orb-runner session create REPO SHA
sudo orb-runner session run SESSION node --version
sudo orb-runner watch JOB
sudo orb-runner session status SESSION
sudo orb-runner session history SESSION
sudo orb-runner session patch SESSION 0
sudo orb-runner session rollback SESSION 1
sudo orb-runner session cancel SESSION
sudo orb-runner session close SESSION
```

Session patch CLI returns JSON with a Base64 range, not raw patch bytes. See [artifact retrieval](runner-artifacts.md).

## HTTP and MCP contracts

All HTTP routes require Runner bearer authentication; remote edge also requires Access. POST bodies are bounded to 8192 bytes for submission/session routes.

| HTTP                                               | MCP                                             |
| -------------------------------------------------- | ----------------------------------------------- |
| GET /info                                          | runner_info                                     |
| POST /jobs                                         | runner_submit, runner_submit_ref                |
| GET /jobs/:id                                      | runner_status                                   |
| GET /jobs/:id/logs                                 | runner_logs                                     |
| POST /jobs/:id/cancel                              | runner_cancel                                   |
| GET /jobs/:id/manifest                             | runner_patch_manifest                           |
| GET /jobs/:id/artifact                             | runner_patch_read (verified ranges)             |
| POST /sessions {repository,sha,ttlMs?}             | runner_session_create                           |
| GET /sessions?repository=...                       | runner_session_list                             |
| GET /sessions/:id                                  | runner_session_status                           |
| POST /sessions/:id/run {argv}                      | runner_session_run                              |
| GET /sessions/:id/history                          | runner_session_history                          |
| GET /sessions/:id/patch?generation=&offset=&limit= | runner_session_patch                            |
| POST /sessions/:id/rollback {generation}           | runner_session_rollback                         |
| POST /sessions/:id/close {}                        | runner_session_close                            |
| POST /sessions/:id/cancel {}                       | CLI session cancel or runner_cancel with job ID |

Run returns HTTP 202 and job ID; poll rather than keeping a request open. Patch range limit 1–16384 bytes, default 8192. Pin generation when paging to avoid mixing checkpoints. Verify final length and SHA-256. Source registration, Worker deployment and client tool discovery are separate checks. The ChatGPT connector now exposes all eight session tools, both patch retrieval tools, and both developer task enum values. Direct MCP session lifecycle, patch retrieval, rollback, failure and cancellation have been verified against live release 2c94116.

## Troubleshooting and source map

503 can indicate drain or storage maintenance; inspect /admission and /info, wait for collection, verify session state before retrying. Never blindly resubmit an ambiguous accepted request. Session recovery after abrupt interruption is not yet production-tested; interrupted registry rows are marked failed, not replayed. Orphan cleanup and recovery of administrative job rows require operator attention.

Source: packages/runner-core/src/{index,executor,workspace-bootstrap,preparation,prepared-image,queue,worker-pool,execution-admission,storage-gc,session-registry,session-checkpoints,session-restore,session-runtime,session-transport,session-manager,session-service,http}.mjs. MCP: apps/api/src/mcp/runner.ts and job-schemas.ts. CLI: deploy/runner/control.sh.

## Developer Toolkit (V2.3)

The MCP toolkit operates on an isolated checkpoint-backed developer session, not the host checkout. Preparation v14 stages the toolkit in /opt/orb-tools. Create a session pinned to a repository and commit SHA before invoking these tools.

| MCP tool              | Inputs besides sessionId                  | Result                                         |
| --------------------- | ----------------------------------------- | ---------------------------------------------- |
| runner_session_read   | path, start (1), count (100, max 500)     | Lines and file SHA-256                         |
| runner_session_tree   | path (.)                                  | Immediate directory entries, max 500           |
| runner_session_search | query, limit (100, max 500)               | Literal matches with line and column           |
| runner_session_edit   | path, expectedSha256, search, replacement | Unique exact replacement                       |
| runner_session_write  | path, text, optional expectedSha256       | Exclusive creation or hash-checked replacement |
| runner_session_diff   | offset, limit (8192, max 16384)           | Verified cumulative patch, Base64 page         |

The first five operations return a job ID. Poll runner_status until terminal, then retrieve JSON command output via runner_logs (Base64-encoded log events). Diff reads the current checkpoint directly. Submit operations sequentially within a session. Read, tree and search currently publish redundant checkpoint generations; diff does not.

Text files are limited to 256 KiB, and serialized command arguments to 6000 bytes, so MCP writes and replacements have a smaller effective payload budget. Search is literal, bounded to 5000 entries and 16 MiB scanned. Reserved paths, traversal and symlink access are rejected by toolkit primitives. Close the session when finished. No toolkit operation pushes a Git commit.

### Production evidence (2026-12-16)

Runner release 84b35f0129b13b58d126d3e8c5ebf11865c9319c; session 933b4214-af21-47a6-8cd6-2e24e5476591. All six MCP tools passed basic live smoke tests: write created a text file, read returned its content and hash, edit replaced alpha with beta, search found the file at line 1, tree listed the file, and diff returned the expected cumulative patch. All five execution jobs succeeded with cleanup confirmed. The session was closed without publishing its changes. Initial write took approximately 107 seconds end-to-end; command duration was 430 ms. Subsequent read, search and tree command durations were 532, 839 and 416 ms respectively.

This is basic functional validation, not exhaustive adversarial, restart or concurrency testing. Git delivery remains a separate future feature.
