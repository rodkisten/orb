# Orb Runner deployment

Use a dedicated VM or isolated Docker daemon for repository execution. Do not grant the runner access to the production Docker socket. Docker group membership is effectively root access.

1. Provision a dedicated builder and registry credentials.
2. Set NODE_BASE, RUST_BASE and PYTHON_BASE to trusted upstream image references pinned by digest, PNPM_VERSION to an exact version, and ORB_RUNNER_REGISTRY / ORB_RUNNER_BUILDER.
3. Run bash deploy/runner/publish-images.sh and copy the resulting digest references into the protected environment file.
4. Run sudo bash deploy/runner/install.sh. This does not start or enable the service.
5. Configure the dedicated rootless Docker daemon, registry authentication, repository allowlist and random bearer token. Set ORB_RUNNER_DOCKER_HOST to the runner-owned rootless socket.
6. The production edge uses the remotely managed tunnel `orb-runner-vps` at `runner.orb.migos.club`, protected by the `orb · Runner` Access application and the existing `orb-bootstrap` service token. Install the connector with `sudo bash deploy/runner/install-tunnel.sh`. The script installs `cloudflared` from Cloudflare's signed APT repository when needed, fetches the remote tunnel token with a short-lived in-memory API token, and never commits either credential.
7. Synchronize the local bearer token to the GitHub production secret `ORB_RUNNER_TOKEN`, deploy the API, then validate a real job for each language before enabling production use. Use deploy/runner/control.sh for submit, status, logs, watch and cancellation.

Python requires hashed wheel dependencies including pytest/ruff where needed. Rust requires a Cargo.lock. Node supports npm and pnpm lockfiles. Repository Dockerfile builds are not enabled yet.

## Production edge

- Tunnel: `orb-runner-vps`
- Hostname: `runner.orb.migos.club`
- Origin: `http://127.0.0.1:8789`
- Access: service-auth only
- Expected anonymous response: HTTP `403`
- Expected authenticated Runner probe: Access-only `401`, Access + Runner bearer `404` for a nonexistent job

## Developer execution

The `dev-exec` task executes custom development commands inside
the existing isolated Runner environment.

Example MCP request using `runner_submit_ref`:

    {
      "repository": "rodkisten/orb",
      "ref": "main",
      "task": "dev-exec",
      "args": ["pnpm", "--filter", "@orb/api", "typecheck"]
    }

The first argument is the executable. Remaining arguments are
passed directly to the process without shell interpolation.

Supported use cases include custom package scripts, workspace
commands, compilers, test runners, formatters and local shell
commands when their executables exist in the prepared image.

### Execution boundaries

- Repository authorization remains mandatory.
- Branch references resolve to immutable commit SHAs.
- Execution uses the existing digest-pinned prepared image.
- Developer execution cannot select persistent fast mode.
- Network access is disabled.
- Container root filesystem remains read-only.
- Linux capabilities are dropped.
- Processes run as the existing unprivileged container user.
- CPU, memory, process count, output and duration remain bounded.
- No production Docker socket or host credentials are mounted.
- Dependencies come from trusted image preparation.
- Workspace changes are temporary and are not automatically committed.

Use `runner_status`, `runner_logs` and `runner_cancel` for
observation and cancellation.

Fixed tasks preserve their predefined arguments. Use `dev-exec`
when custom arguments or a different executable are required.

## Developer patch execution

The `dev-exec-patch` task executes arbitrary developer commands
inside the isolated Runner and exports their workspace changes
as a bounded Git patch.

- Immutable repository and base commit identity.
- Binary-safe Git patch generation.
- Maximum artifact size of 8 MiB.
- Structural validation before publication.
- SHA-256 verification during retrieval.
- No host mounts or Docker socket access.
- No automatic patch application.
- Command output is streamed separately from patch bytes.
- Node.js is required inside the prepared execution image.

### CLI

    sudo orb-runner submit REPO SHA dev-exec-patch COMMAND ARGS
    sudo orb-runner watch JOB_ID
    sudo orb-runner manifest JOB_ID
    sudo orb-runner artifact JOB_ID > changes.patch
    git apply --stat changes.patch

### MCP

- `runner_submit` and `runner_submit_ref` accept `dev-exec-patch`.
- `runner_patch_manifest` returns artifact identity and checksum.
- `runner_patch_read` returns verified Base64 byte ranges.

Previously prepared images may lack the trusted patch tools.
Use a newly prepared revision when testing this feature.

Artifacts are untrusted output. Review their contents and verify
applicability against the original revision before applying them.

## Developer sessions V2.2

Sessions preserve cumulative Git checkpoints between isolated containers.

Commands:

- `sudo orb-runner session create REPO SHA`
- `sudo orb-runner session run SESSION node --version`
- `sudo orb-runner watch JOB`
- `sudo orb-runner session status SESSION`
- `sudo orb-runner session history SESSION`
- `sudo orb-runner session patch SESSION OFFSET`
- `sudo orb-runner session rollback SESSION GENERATION`
- `sudo orb-runner session close SESSION`

Session commands share Runner concurrency, storage admission and administrative
drain with ordinary jobs. Checkpoints preserve Git-visible changes, not ignored
files, dependency installations or arbitrary filesystem state.

Interrupted sessions are quarantined rather than replayed automatically.
