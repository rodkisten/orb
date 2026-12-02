# Orb Runner

The Orb Runner executes a small allowlisted set of tasks for immutable Git commit SHAs on a dedicated VPS. It never accepts arbitrary shell commands or mutable refs.

## Trust boundary

Execution is split into two phases.

### Preparation

Preparation may use network access. The runner:

- checks out an allowlisted repository at an immutable 40-character commit SHA;
- validates the repository package-manager profile;
- verifies the lockfile and supply-chain policy;
- installs dependencies with the exact pinned package-manager version;
- builds and publishes a digest-pinned prepared image;
- registers the image only when repository, SHA and lockfile provenance match.

Credentials used during checkout or image publication are not passed to the job container.

### Execution

Repository code and package scripts are untrusted. Jobs run in disposable rootless Docker containers with:

- `--network=none`;
- a read-only root filesystem;
- non-root UID/GID `10001:10001`;
- all Linux capabilities dropped;
- `no-new-privileges`;
- bounded CPU, memory, PID count, timeout and log output;
- writable tmpfs only for `/tmp` and `/scratch`;
- digest-pinned images with `--pull=never`;
- no Docker socket or host credentials.

The prepared workspace remains immutable. Source files are copied into `/scratch`. For pnpm workspaces, `/scratch/node_modules` is a real writable directory so pnpm can maintain its task-run state, while dependency entries point back to the immutable prepared image.

## pnpm offline execution

Prepared TypeScript images are created with a frozen lockfile and supply-chain verification before execution. Runtime jobs therefore set:

`pnpm --config.verify-deps-before-run=false …`

This disables pnpm's pre-script dependency reconciliation, which would otherwise spawn another `pnpm install` inside the network-isolated container. It does not disable the preparation-time frozen install or lockfile verification.

The runner also reuses the verified pnpm metadata cache from the prepared image. Runtime network access remains disabled.

## Lifecycle

Jobs move through:

`queued → running → succeeded | failed | timed_out | canceled`

The worker persists bounded binary logs with cursors, exposes authenticated status/log/cancel operations, recovers interrupted jobs as failed after startup cleanup, and runs a bounded worker pool. `ORB_RUNNER_CONCURRENCY` defaults to 2 and accepts 1 through 4 slots. Jobs for the same immutable commit share one preparation build while retaining independent execution cancellation.

## Remote edge

The local HTTP service listens on loopback and is exposed through the dedicated Cloudflare Tunnel at `runner.orb.migos.club`. Cloudflare Access service authentication protects the edge, and the Runner itself requires a separate Bearer [REDACTED]

The authenticated `/info` endpoint reports the exact installed Git release SHA, configured concurrency and Node.js runtime version. The local control CLI exposes the same data through `orb-runner info`.

The Orb MCP server exposes fixed tools for runner identity, submit, status, logs and cancellation. Production deploy smoke tests verify both Access protection and MCP-to-Runner routing.

## Git-aware Node workspaces

Node/npm/pnpm Runner jobs keep the immutable-SHA execution model but now retain shallow Git metadata inside the prepared workspace.

Preparation still performs the authenticated fetch outside the untrusted job container. After the exact SHA is verified, the Node workspace receives a new local `.git` database created from that already-fetched object graph. It is detached at the requested SHA, has a normal public `origin` URL and contains no GitHub credential or authorization header.

This enables local repository-aware commands during execution, including:

- `git status`;
- `git rev-parse HEAD`;
- `git log`;
- `git diff`;
- version/changelog tools that inspect Git metadata.

The Node base image explicitly installs `git` and CA certificates. During execution the workspace copy includes `.git`; before the requested task starts, the executor requires `git rev-parse --verify HEAD` to succeed and emits `git_workspace_ready`.

Runtime network isolation remains unchanged. Job containers still use `--network=none`, receive no GitHub token and cannot perform an authenticated remote `git pull`.

### Safe equivalent of pull

Use `runner_submit_ref` when the desired behavior is “update this branch and run the task”. The MCP tool resolves an allowlisted GitHub branch through the Orbot GitHub App, obtains its current 40-character SHA, then submits that immutable SHA to the Runner.

This keeps remote synchronization in the trusted control plane while repository scripts remain offline and credential-free.


### Direct Git tasks for Node profiles

The Runner task allowlist now includes four local-only Git diagnostics for Node/npm/pnpm repositories:

- `git-status` → `git status --short --branch`;
- `git-head` → `git rev-parse HEAD`;
- `git-log` → `git log -1 --oneline --decorate=short`;
- `git-diff` → `git diff --stat`.

These tasks remain offline and credential-free. Submission against Rust or Python profiles is rejected during preparation.
