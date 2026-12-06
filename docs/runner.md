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

## Git checkout parity across all language profiles

Every supported Runner profile now receives the same local Git contract:

- TypeScript / pnpm;
- npm;
- Rust / Cargo;
- Python.

The trusted checkout phase authenticates to GitHub outside the execution container, fetches the exact immutable commit, exports tracked files, and reconstructs a shallow credential-free `.git` directory at that exact SHA. The prepared image copies both source and repository metadata into `/workspace`; execution copies them into writable `/scratch`.

Inside every supported runner, local repository commands can therefore use:

- `git rev-parse HEAD`;
- `git status`;
- `git log`;
- `git diff`.

Execution remains `--network=none` and no GitHub token is present in `.git/config`, the prepared image or the execution environment. Remote synchronization remains a control-plane operation: `runner_submit_ref` resolves a branch through the Orbot GitHub App and queues the resulting immutable SHA.

The Node, Rust and Python base images all install `git` and `ca-certificates` explicitly. Administrative activation refreshes all three digest-pinned base images, verifies `git --version` inside each published digest and updates `ORB_RUNNER_BASE_IMAGE`, `ORB_RUNNER_NPM_IMAGE`, `ORB_RUNNER_RUST_IMAGE` and `ORB_RUNNER_PYTHON_IMAGE` atomically. Activation rollback restores the previous image bindings together with the previous runtime release.

Validation before live activation completed on the VPS checkout at `f75cb52d47b0588fa357d152d0ac4e303d0c380c`: Node tests, typecheck and Bash checks all passed.

### Activation retry after first all-profile image refresh failure

The first live activation attempt for all-profile Git parity did not replace the running Runner. `orb-runner-upgrade.service` exited with failure and the live release remained `855a3aed4f92b94c45b267ae3bcb60f0ece10309`.

Reviewing the new image refresh path found that it runs `resolve-images.sh` as the rootless `orb-runner` user while that script invokes `node` by command name. The trusted Node runtime lives at `/opt/orb/runtime/bin/node` and was not guaranteed to be present in the restricted refresh `PATH`.

The refresh environment now explicitly uses:

`/opt/orb/runtime/bin:/usr/sbin:/usr/bin:/sbin:/bin`

This keeps image resolution on the trusted runtime and avoids depending on a system-wide Node installation. VPS validation after the fix passed `node-test`, `typecheck` and `bash-check` at `d5ad8d98efc573d5539edeb6c04cc870521d476f`.

## Independent runtime upgrades and base image publication

Runtime activation no longer refreshes or pulls runner base images. It reuses the already approved, digest-pinned image bindings from the protected `/etc/orb-runner.env`. Updates to the Runner source can therefore activate without waiting for GHCR or GitHub Actions.

Base image refresh remains an independent privileged administrative operation. Use `refresh-base-images.sh` separately when Node, Rust or Python base ingredients change and images have been published. It resolves and smoke-tests all three profiles before updating their protected bindings. An activation failure still restores the previous systemd unit, image bindings and runtime release through the existing rollback path.

The separation does not itself introduce local BuildKit-based base publication, automatic fingerprint invalidation or retry reuse of an incomplete candidate. Those require separate changes before the full local image-build design is complete.

## CI-owned base image publication

Base image compilation no longer happens during the privileged VPS activation.

The workflow `.github/workflows/runner-base-images.yml` publishes Node, Rust and Python bases to GHCR from GitHub Actions with `packages: write`. Each profile resolves its upstream image to an immutable digest, builds the Orb base, publishes both the release SHA tag and the `prepared` alias, records the source revision label, pulls the resulting digest and proves `git --version` with networking disabled.

The root-owned `refresh-base-images.sh` now only resolves already-published GHCR tags through the existing rootless `orb-runner` Docker credentials, converts them to immutable digest references, pulls/smoke-tests each digest and atomically updates the four protected Runner image bindings. It contains no `docker buildx build` path and never needs the rootless user to traverse the private `/opt/orb-admin` tree.

This reduces the administrative activation boundary to digest consumption, smoke verification and atomic runtime/env switching.

### Watch command events

`sudo /opt/orb/bin/orb-runner watch JOB_ID --format pretty` (default) displays
command boundaries. Use `watch all` for concurrent jobs with tagged output,
`--format json` for newline-delimited events (output remains base64), or
`--format raw` for unchanged output bytes, suitable for other log filters.
Pretty mode uses plain text and can be piped through `hl`.
The runner tracks the isolated top-level task, not arbitrary subprocesses
inside the container. Duration includes container startup and cleanup.
